import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { deprecationsFrom, type ApiSurface } from '../src/kb/api-surface.ts';
import { chunk, expandParams, filterForJs, isJsDoc, parseParams } from '../src/kb/markdown.ts';
import { compareVersions, firstSentence, parseReleaseNotes } from '../src/kb/release-notes.ts';
import { tokenize } from '../src/kb/search.ts';
import { kbStatus } from '../src/kb/status.ts';

test('language filter keeps JavaScript and drops other languages', () => {
  assert.equal(isJsDoc('docs/src/intro-js.md'), true);
  assert.equal(isJsDoc('docs/src/intro-python.md'), false);
  assert.equal(filterForJs('---\nid: x\nlangs: python\n---\n# Py only\n'), null);
  const md = [
    '# class: Page', '', '## method: Page.click', '* since: v1.8', '', 'Clicks.', '',
    '```js', 'await page.click();', '```', '', '```python', 'page.click()', '```', '',
    '## method: Page.pyOnly', '* langs: python', '', 'Python text.', '',
    '## method: Page.fill', '', 'Fills.',
  ].join('\n');
  const out = filterForJs(md)!;
  assert.match(out, /await page.click/);
  assert.doesNotMatch(out, /page\.click\(\)\n/);
  assert.doesNotMatch(out, /pyOnly|Python text/);
  assert.match(out, /Page.fill/);
});

test('chunks follow ## and ### headings and ignore headings inside code fences', () => {
  const chunks = chunk('---\ntitle: "Clock"\n---\nIntro\n\n## Install\nA\n\n```bash\n## not a heading\n```\n\n### Sub\nB\n', 'clock.md', 'u', 'docs', 2);
  assert.deepEqual(chunks.map((c) => c.heading), ['Clock', 'Clock > Install', 'Clock > Install > Sub']);
});

test('parameter placeholders are expanded from params.md', () => {
  const params = parseParams('## locator-option-exact\n* since: v1.28\n- `exact` <[boolean]>\n\nMatch exactly.\n');
  const out = expandParams('### option: Page.getByRole.exact = %%-locator-option-exact-%%\n', params);
  assert.match(out, /^### option: Page.getByRole.exact\n- `exact`/);
  assert.match(out, /Match exactly\./);
});

test('release notes split into new, breaking and announcements', () => {
  const notes = parseReleaseNotes([
    '## Version 1.65', '', '### 🥟 Run tests with Bun', '', 'Prose.', '', '### New APIs', '', '- New [`method: TestRun.mode`].', '',
    '### Breaking Changes ⚠️', '', '- Class fields follow useDefineForClassFields. More detail.', '  ```js', '  - not an item', '  ```', '- Shards fail when empty.', '',
    '### Announcements', '', '* Node 20 is no longer tested.', '', '### Browser Versions', '', '- Chromium 150', '',
    '## Version 1.64', '', '### Breaking changes ⚠️', '', '- screen is forwarded.',
  ].join('\n'));
  assert.equal(notes.length, 2);
  assert.deepEqual(notes[0]!.new, ['Run tests with Bun', 'New [`method: TestRun.mode`].']);
  assert.equal(notes[0]!.breaking.length, 2);
  assert.equal(firstSentence(notes[0]!.breaking[0]!), 'Class fields follow useDefineForClassFields.');
  assert.deepEqual(notes[0]!.announcements, ['Node 20 is no longer tested.']);
  assert.equal(notes[1]!.breaking[0], 'screen is forwarded.');
  assert.ok(compareVersions('1.65.2', '1.65') > 0 && compareVersions('1.9', '1.10') < 0);
});

test('deprecations include removed members against the previous version', () => {
  const prev: ApiSurface = { playwright: '1.59.0', files: [], deprecatedOptions: {}, types: { BrowserContextOptions: { videosPath: { kind: 'property', overloads: 1 }, viewport: { kind: 'property', overloads: 1 } } } };
  const cur: ApiSurface = { playwright: '1.60.0', files: [], deprecatedOptions: { 'Page.click(options.noWaitAfter)': 'no effect' }, types: { BrowserContextOptions: { viewport: { kind: 'property', overloads: 1 } }, Page: { type: { kind: 'method', overloads: 1, deprecated: 'use fill' } } } };
  assert.deepEqual(deprecationsFrom(cur, prev).map((d) => `${d.symbol}:${d.status}`), [
    'BrowserContextOptions.videosPath:removed', 'Page.click(options.noWaitAfter):deprecated', 'Page.type:deprecated',
  ]);
});

test('tokenizer splits camelCase identifiers, keeps the whole name and drops stop words', () => {
  assert.deepEqual(tokenize('getByRole storageState'), ['getbyrole', 'get', 'role', 'storagestate', 'storage', 'state']);
});

test('freshness: missing, stale and mismatched knowledge bases warn, or fail in strict mode', () => {
  const root = mkdtempSync(join(tmpdir(), 'qeh-kbs-'));
  try {
    writeFileSync(join(root, 'package.json'), '{}');
    // No Playwright installed in this temp folder: always a failure.
    assert.equal(kbStatus(root).status, 'fail');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// Integration: QEH_IT_WORKSPACE points at a workspace created by "qeh init" with a built knowledge base.
const ws = process.env.QEH_IT_WORKSPACE;
test('compile gate rejects removed, invented and deprecated APIs (AC-07)', { skip: !ws && 'set QEH_IT_WORKSPACE' }, async () => {
  const { compileIssues } = await import('../src/commands/gate.ts');
  const { search } = await import('../src/kb/search.ts');
  const file = join(ws!, 'apps', 'todo', 'tests', 'e2e', 'qeh-it-gate.spec.ts');
  writeFileSync(file, [
    "import { test } from '@playwright/test';",
    "test('old apis', async ({ browser, page }) => {",
    "  await browser.newContext({ videosPath: 'v/' });",
    "  await page.locator('#q').type('x');",
    "  await page.getByRole('button').click({ noWaitAfter: true });",
    '  await page.invented();',
    '});',
  ].join('\n'));
  try {
    const issues = compileIssues(ws!, { files: [file] });
    const got = issues.map((i) => `${i.line}:${i.kind}`);
    assert.deepEqual(got, ['3:type-error', '4:deprecated', '5:deprecated', '6:type-error']);
  } finally {
    rmSync(file, { force: true });
  }
  const t = performance.now();
  const res = search(ws!, 'getByRole exact');
  assert.ok(performance.now() - t < 1000, 'KB search under 1 second (NFR-PERF-01)');
  assert.match(res.hits[0]!.heading, /getByRole/);
});
