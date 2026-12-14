import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildAgents, composeAgent, splitFrontmatter } from '../src/agents/build.ts';
import { preNavigateHook } from '../src/commands/hook.ts';
import { recordReview } from '../src/commands/gates.ts';
import { sha256 } from '../src/core/fsutil.ts';
import { workspace } from './helpers.ts';

const UPSTREAM = '---\nname: playwright-test-generator\ndescription: upstream\ntools: Glob, Read, mcp__pt__write_test, mcp__pt__snapshot\nmodel: sonnet\n---\n\nUpstream body text.\n';

test('composition: upstream tools filtered and extended, body embedded, model policy and overlay applied', () => {
  const root = workspace();
  mkdirSync(join(root, 'knowledge', 'agents', 'playwright'), { recursive: true });
  writeFileSync(join(root, 'knowledge', 'agents', 'playwright', 'playwright-test-generator.md'), UPSTREAM);
  mkdirSync(join(root, '.claude', 'agent-overlays'), { recursive: true });
  writeFileSync(join(root, '.claude', 'agent-overlays', 'qe-x.md'), 'Team rule.');
  const src = '---\nname: qe-x\ndescription: "Harness: x"\nmodel: generator\nupstream: playwright-test-generator\ntools-remove: mcp__pt__write_test\ntools-add: Bash, Edit\n---\nRules first.\n\n{{upstream}}\n';
  const { content } = composeAgent(root, src, { generator: 'strongest' });
  const { front, body } = splitFrontmatter(content);
  assert.equal(front.name, 'qe-x');
  assert.equal(front.description, 'Harness: x');
  assert.equal(front.model, 'opus');
  assert.equal(front.tools, 'Glob, Read, mcp__pt__snapshot, Bash, Edit');
  assert.ok(body.indexOf('Rules first.') < body.indexOf('Upstream body text.'));
  assert.match(body, /## Workspace additions\n\nTeam rule\./);
});

test('build installs agents, skills and commands idempotently and protects hand edits', async () => {
  const root = workspace();
  const first = await buildAgents(root);
  const agents = readdirSync(join(root, '.claude', 'agents')).filter((f) => f.startsWith('qe-'));
  assert.equal(agents.length, 13);
  const skills = readdirSync(join(root, '.claude', 'skills'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  assert.equal(skills.length, 21);
  assert.equal(readdirSync(join(root, '.claude', 'commands')).filter((f) => f.endsWith('.md')).length, 10);
  for (const f of agents) {
    const { front } = splitFrontmatter(readFileSync(join(root, '.claude', 'agents', f), 'utf8'));
    assert.ok(front.name && front.description && ['opus', 'sonnet', 'haiku'].includes(String(front.model)), f);
  }
  for (const s of skills) {
    const { front } = splitFrontmatter(readFileSync(join(root, '.claude', 'skills', s, 'SKILL.md'), 'utf8'));
    assert.equal(front.name, s);
    assert.ok(String(front.description).length > 40);
  }
  assert.ok(first.data!.written.length > 20);
  const second = await buildAgents(root);
  assert.equal(second.data!.written.length, 0);

  // An unedited file from an older harness, checked out with CRLF on Windows, is still updated, not a conflict.
  const lockFile = join(root, '.claude', 'qeh.lock.json');
  const older = readFileSync(join(root, '.claude', 'agents', 'qe-planner.md'), 'utf8') + 'older harness line\n';
  writeFileSync(lockFile, JSON.stringify({ ...JSON.parse(readFileSync(lockFile, 'utf8')), '.claude/agents/qe-planner.md': sha256(older) }));
  writeFileSync(join(root, '.claude', 'agents', 'qe-planner.md'), older.replace(/\n/g, '\r\n'));
  const crlf = await buildAgents(root);
  assert.deepEqual(crlf.data!.conflicts, []);
  assert.deepEqual(crlf.data!.written, ['.claude/agents/qe-planner.md']);

  appendFileSync(join(root, '.claude', 'agents', 'qe-reviewer.md'), '\nlocal edit\n');
  const third = await buildAgents(root);
  assert.deepEqual(third.data!.conflicts, ['.claude/agents/qe-reviewer.md']);
  assert.match(readFileSync(join(root, '.claude', 'agents', 'qe-reviewer.md'), 'utf8'), /local edit/);
  assert.ok(existsSync(join(root, 'knowledge', 'agents', 'harness', 'agents', 'qe-reviewer.md')));
});

test('navigation hook allows app hosts and blocks everything else (NFR-SAF-01)', async () => {
  const root = workspace();
  const allow = await preNavigateHook(root, { tool_input: { url: 'https://staging.shop.example/cart' } });
  assert.equal(allow, 0);
  const origWrite = process.stderr.write.bind(process.stderr);
  process.stderr.write = (() => true) as typeof process.stderr.write;
  try {
    assert.equal(await preNavigateHook(root, { tool_input: { url: 'https://evil.example/' } }), 2);
  } finally {
    process.stderr.write = origWrite;
  }
  assert.equal(await preNavigateHook(root, { tool_input: { url: 'about:blank' } }), 0);
});

test('reviews: authors cannot approve their own work (FR-AGT-05)', () => {
  const root = workspace();
  const target = 'apps/shop/tests/seed.spec.ts';
  assert.equal(recordReview(root, 'shop', target, 'accept', 'agent:qe-generator', '').status, 'fail');
  assert.equal(recordReview(root, 'shop', target, 'accept', 'someone', '').status, 'fail');
  const ok = recordReview(root, 'shop', target, 'accept', 'human:qe-lead', 'looks right');
  assert.equal(ok.status, 'ok');
  assert.equal(ok.data!.hash.length, 16);
  rmSync(join(root, 'apps', 'shop', 'model', 'reviews.json'));
});

// Static gates need TypeScript, so they run against an installed workspace.
const ws = process.env.QEH_IT_WORKSPACE;
test('static gates G2, G3 and G7 catch forbidden patterns and untraceable tests', { skip: !ws && 'set QEH_IT_WORKSPACE' }, async () => {
  const { staticFindings } = await import('../src/commands/gates.ts');
  const app = 'qeh-it-gates';
  const appDir = join(ws!, 'apps', app);
  const { scaffoldApp } = await import('../src/commands/init.ts');
  rmSync(appDir, { recursive: true, force: true });
  try {
    scaffoldApp(ws!, { app, url: 'https://demo.playwright.dev/todomvc/', envName: 'demo', envClass: 'non-prod', style: 'playwright', force: false });
    writeFileSync(join(appDir, 'tests', 'steps', 'bad.steps.ts'), [
      "import { expect } from '@playwright/test';",
      "import { defineStep } from '@harshasuraweera/playwright-harness/steps';",
      "export const s = defineStep('x', async ({ page }) => {",
      '  await page.waitForTimeout(100);',
      "  await page.locator('//div[2]/span').click();",
      '  // the overlay animates in; a forced click is the documented workaround',
      "  await page.getByRole('button').click({ force: true });",
      '  expect(1).toBe(1);',
      '});',
    ].join('\n'));
    writeFileSync(join(appDir, 'tests', 'e2e', 'orphan.spec.ts'), "import { test } from '@playwright/test';\ntest.only('no header', async ({ page }) => { await page.goto('/'); });\n");
    const got = staticFindings(ws!, app).map((f) => `${f.gate}:${f.file.split('/').pop()}:${f.line}`).sort();
    assert.deepEqual(got, ['G2:bad.steps.ts:8', 'G2:orphan.spec.ts:2', 'G3:bad.steps.ts:4', 'G3:bad.steps.ts:5', 'G3:orphan.spec.ts:2', 'G7:orphan.spec.ts:1']);
  } finally {
    rmSync(appDir, { recursive: true, force: true });
  }
});
