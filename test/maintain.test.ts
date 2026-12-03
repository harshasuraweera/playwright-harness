import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import ts from 'typescript';
import { codeViolations } from '../src/heal/heal.ts';
import { classify, type Failure, signature } from '../src/triage/triage.ts';

const failure = (error: string, over: Partial<Failure> = {}): Failure => ({ test: 't', project: 'chromium', file: 'a.spec.ts', rules: [], status: 'unexpected', error, attachments: [], ...over });

test('triage classifies by evidence: environment, test, data, product, flaky', () => {
  assert.equal(classify(failure('page.goto: net::ERR_CONNECTION_REFUSED at http://x/')).category, 'environment');
  assert.equal(classify(failure("qeh: no session for role \"admin\" (auth/admin.json)")).category, 'environment');
  assert.equal(classify(failure('Error: strict mode violation: getByRole(\'button\') resolved to 2 elements')).category, 'test-defect');
  assert.equal(classify(failure('Error: status of POST /cart\nExpected value: 201\nReceived array: [409]\n409 product is out of stock')).category, 'data');
  assert.deepEqual(classify(failure('Expected value: 500\nReceived array: [200]')).category, 'product-defect');
  assert.equal(classify(failure('expect(locator).toHaveText(expected) failed\nExpected: "2 items left"\nReceived: "3 items left"')).category, 'product-defect');
  assert.equal(classify(failure('whatever', { status: 'flaky' })).category, 'flaky');
});

test('"element not found" is settled by the page snapshot at failure (AC-09)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qeh-tri-'));
  const broken = join(dir, 'broken.md');
  const intact = join(dir, 'intact.md');
  writeFileSync(broken, '- heading "Something went wrong" [level=1]');
  writeFileSync(intact, '- heading "Admin" [level=1]\n- table "Users"');
  const err = 'Error: expect(locator).toBeVisible() failed\nLocator: getByRole(\'heading\', { name: \'Admin\' })\nExpected: visible\nReceived: <element(s) not found>';
  assert.equal(classify(failure(err)).confidence, 'low');
  assert.equal(classify(failure(err, { attachments: [{ name: 'error-context', path: broken }] })).category, 'product-defect');
  assert.equal(classify(failure(err, { attachments: [{ name: 'error-context', path: intact }] })).category, 'test-defect');
});

test('signatures ignore volatile values so one root cause is one group', () => {
  const a = signature(failure('Error: timed out after 5000ms waiting for "Order 123" at http://a/x/9f3c2a1b', { step: 'Then the order "A" shows' }));
  const b = signature(failure('Error: timed out after 7000ms waiting for "Order 987" at http://b/y/0a1b2c3d', { step: 'Then the order "B" shows' }));
  assert.equal(a, b);
});

const BEFORE = `
export const s = defineStep('x', async ({ page }) => {
  await page.getByPlaceholder('What').fill('a');
  await expect(page.getByTestId('todo-title')).toHaveText(['a']);
  await expect(page.getByTestId('count')).toHaveCount(1);
});`;

test('heal check: a locator change is allowed (AC-09)', () => {
  const after = BEFORE.replace("getByTestId('todo-title')", "getByRole('listitem')").replace("getByPlaceholder('What')", "getByRole('textbox', { name: 'What' })");
  assert.deepEqual(codeViolations(ts, 'f.ts', BEFORE, after), []);
});

test('heal check: weakening is refused (AC-09)', () => {
  const rules = (after: string) => codeViolations(ts, 'f.ts', BEFORE, after).map((v) => v.rule);
  assert.deepEqual(rules(BEFORE.replace(".toHaveText(['a'])", '.toBeVisible()')), ['assertion-removed-or-changed']);
  assert.deepEqual(rules(BEFORE.replace('toHaveCount(1)', 'toHaveCount(2)')), ['assertion-removed-or-changed']);
  assert.deepEqual(rules(BEFORE.replace("  await expect(page.getByTestId('count')).toHaveCount(1);\n", '')), ['assertion-removed-or-changed']);
  assert.deepEqual(rules(BEFORE.replace("await expect(page.getByTestId('count')).toHaveCount(1);", "try { await expect(page.getByTestId('count')).toHaveCount(1); } catch {}")), ['try-catch-around-assertion']);
  assert.deepEqual(rules(BEFORE.replace(".toHaveCount(1)", '.toHaveCount(1, { timeout: 60000 })')), ['assertion-removed-or-changed', 'longer-timeout']);
  assert.deepEqual(rules(BEFORE.replace("await page.getByPlaceholder('What').fill('a');", "test.skip(true, 'flaky');")), ['skip-without-ticket']);
  assert.deepEqual(rules(BEFORE.replace("await page.getByPlaceholder('What').fill('a');", "test.skip(true, 'SHOP-42 broken upstream');")), []);
});

// CI generation needs an installed workspace (Playwright version for the image tag).
const ws = process.env.QEH_IT_WORKSPACE;
test('AC-08: generated pipelines parse, pin the image and only call qeh', { skip: !ws && 'set QEH_IT_WORKSPACE' }, async () => {
  const YAML = (await import('yaml')).default;
  const { ciFiles } = await import('../src/ci/ci.ts');
  const { installedPlaywright } = await import('../src/commands/doctor.ts');
  const pw = installedPlaywright(ws!);
  for (const provider of ['github', 'gitlab', 'jenkins'] as const) {
    const files = await ciFiles(ws!, provider);
    assert.ok(files.length >= 2, provider);
    for (const f of files) {
      if (provider !== 'jenkins') assert.doesNotThrow(() => YAML.parse(f.content), f.path);
      for (const m of f.content.matchAll(/playwright:v([\d.]+)/g)) assert.equal(m[1], pw, f.path);
      assert.doesNotMatch(f.content, /npx playwright test/, f.path);
      if (f.path !== '.gitlab-ci.yml') assert.match(f.content, /npx qeh (run|audit|kb refresh|results merge)|\/qe-triage/, f.path); // the root GitLab file only includes
    }
  }
});
