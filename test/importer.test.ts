import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { canonicalId, loadCases, slug } from '../src/cases/schema.ts';
import { maskText, normalizePriority, qualityIssues, splitNumbered } from '../src/importer/build.ts';
import { importCases } from '../src/importer/import.ts';
import { detect } from '../src/importer/mapping.ts';
import { parseCsv, readXlsx } from '../src/importer/readers.ts';
import { testRailRows, testRailXml, toCsv, workspace, xlsx } from './helpers.ts';

function treeHash(dir: string): string {
  const h = createHash('sha256');
  const walk = (d: string) => {
    for (const e of readdirSync(d).sort()) {
      const p = join(d, e);
      if (statSync(p).isDirectory()) walk(p);
      else h.update(p).update(readFileSync(p));
    }
  };
  walk(dir);
  return h.digest('hex');
}

test('CSV: BOM, quotes, doubled quotes, embedded newlines and semicolon delimiter', () => {
  assert.deepEqual(parseCsv('﻿a,b\r\n"x, ""y""","line1\nline2"\r\n'), [['a', 'b'], ['x, "y"', 'line1\nline2']]);
  assert.deepEqual(parseCsv('a;b\n1;2\n'), [['a', 'b'], ['1', '2']]);
});

test('XLSX: reads every sheet with inline strings and gaps', () => {
  const sheets = readXlsx(xlsx([{ name: 'One', rows: [['ID', 'Title'], ['C1', 'First']] }, { name: 'Two', rows: [['ID', 'Title', 'Notes'], ['C2', 'Second & <more>', '']] }]));
  assert.deepEqual(sheets.map((s) => s.name), ['One', 'Two']);
  assert.equal(sheets[1]!.rows[0]!.Title, 'Second & <more>');
  assert.equal(sheets[1]!.rows[0]!.Notes, '');
});

test('IDs, slugs, priorities and step splitting', () => {
  assert.equal(canonicalId('C1042'), 'TC-1042');
  assert.equal(canonicalId('1042'), 'TC-1042');
  assert.equal(canonicalId('abc_12'), 'TC-ABC-12');
  assert.equal(slug('Checkout – with a VALID card!'), 'checkout-with-a-valid-card');
  const m = detect('csv', [{ name: 'x', columns: ['ID', 'Title', 'Section'], rows: [] }]).mapping;
  assert.equal(normalizePriority('Critical', m).value, 'critical');
  assert.equal(normalizePriority('P1', m).value, 'high');
  assert.equal(normalizePriority('Whenever', m).known, false);
  assert.deepEqual(splitNumbered('1. Open cart\n2. Pay\n   with card'), [{ n: 1, text: 'Open cart' }, { n: 2, text: 'Pay with card' }]);
  assert.deepEqual(splitNumbered('- one\n- two'), [{ text: 'one' }, { text: 'two' }]);
});

test('masking keeps synthetic data and masks personal data and secrets', () => {
  const r = maskText('mail buyer@example.com and jane.doe@corp.io, card 4111 1111 1111 1111 and 4012888888881881, key ghp_abcdefghijklmnopqrstuvwxyz0123');
  assert.match(r.text, /buyer@example\.com/);
  assert.match(r.text, /4111 1111 1111 1111/);
  assert.doesNotMatch(r.text, /jane\.doe|4012888888881881|ghp_/);
  assert.equal(r.count, 3);
});

test('quality checks queue problem cases and keep advisories separate', () => {
  const codes = (steps: { action: string; expected?: string }[]) => qualityIssues({ steps }).map((i) => `${i.code}:${i.severity}`);
  assert.deepEqual(codes([]), ['missing-steps:blocking']);
  assert.deepEqual(codes([{ action: 'Open the cart page' }]), ['missing-expected:blocking']);
  assert.ok(codes([{ action: 'Check everything', expected: 'Works as expected' }]).includes('vague-wording:blocking'));
  assert.deepEqual(codes([{ action: 'Open the cart and click Pay', expected: 'Order is placed' }]), ['compound-step:advisory']);
  assert.deepEqual(codes([{ action: 'Add the todo "Milk"', expected: 'The todo list shows it' }]), []);
});

for (const format of ['csv', 'xlsx', 'xml'] as const) {
  test(`AC-02: 500-case TestRail ${format} export imports completely and re-imports with no changes`, async () => {
    const root = workspace();
    const file = join(root, 'apps', 'shop', 'inputs', `export.${format}`);
    if (format === 'csv') writeFileSync(file, toCsv(testRailRows(500)));
    if (format === 'xlsx') writeFileSync(file, xlsx([{ name: 'Cases', rows: testRailRows(500) }]));
    if (format === 'xml') writeFileSync(file, testRailXml(500));

    const dry = await importCases(root, { app: 'shop', file: `export.${format}`, apply: false });
    assert.equal(dry.data!.counts.cases, 500);
    assert.equal(loadCases(join(root, 'apps', 'shop', 'cases')).cases.length, 0, 'dry run writes no cases');
    const refused = await importCases(root, { app: 'shop', file: `export.${format}`, apply: true });
    assert.equal(refused.status, 'fail', 'unapproved mapping blocks apply');

    const t = performance.now();
    const first = await importCases(root, { app: 'shop', file: `export.${format}`, apply: true, approveMapping: true });
    assert.ok(performance.now() - t < 120_000);
    const r = first.data!;
    assert.equal(r.counts.added, 500);
    assert.equal(r.counts.needsClarification, 0);
    const { cases } = loadCases(join(root, 'apps', 'shop', 'cases'));
    assert.equal(cases.length, 500);
    const c = cases.find((x) => x.case.id === 'TC-1001')!.case;
    assert.deepEqual(c.section, ['Shop', 'Cart']);
    assert.equal(c.title, 'Case 1 for Cart');
    assert.deepEqual(c.preconditions, ['User is signed in']);
    assert.equal(c.steps.length, 2);
    assert.equal(c.steps[1]!.expected, 'Confirmation 1 is displayed');
    assert.equal(c.priority, 'high');
    assert.deepEqual(c.refs, ['SHOP-1']);
    assert.ok(JSON.stringify(c.extra).includes('Automated'), 'custom field preserved under extra');
    assert.ok(!JSON.stringify(c).includes('Jane Tester'), 'personal data masked');

    const before = treeHash(join(root, 'apps', 'shop', 'cases'));
    const second = await importCases(root, { app: 'shop', file: `export.${format}`, apply: true });
    assert.equal(second.data!.counts.unchanged, 500);
    assert.equal(treeHash(join(root, 'apps', 'shop', 'cases')), before, 'second import changes nothing');
  });
}

test('diff-aware re-import: changed, removed and stale tests are reported', async () => {
  const root = workspace();
  const file = join(root, 'apps', 'shop', 'inputs', 'cases.csv');
  const rows = testRailRows(5);
  writeFileSync(file, toCsv(rows));
  await importCases(root, { app: 'shop', file: 'cases.csv', apply: true, approveMapping: true });
  const spec = join(root, 'apps', 'shop', 'tests', 'e2e', 'tc-1002.spec.ts');
  writeFileSync(spec, '// qeh:generated case=TC-1002 rules=none source=testrail:C1002 hash=0000000000000000\n');
  rows[3]![1] = 'Case 2 renamed'; // C1002's first row
  writeFileSync(file, toCsv(rows.filter((r) => r[0] !== 'C1005').slice(0, -1)));
  const res = await importCases(root, { app: 'shop', file: 'cases.csv', apply: true });
  assert.deepEqual(res.data!.changes.changed, ['TC-1002']);
  assert.deepEqual(res.data!.changes.removed, ['TC-1005']);
  assert.deepEqual(res.data!.staleTests, ['apps/shop/tests/e2e/tc-1002.spec.ts']);
  const removed = loadCases(join(root, 'apps', 'shop', 'cases')).cases.find((c) => c.case.id === 'TC-1005')!;
  assert.equal(removed.case.status, 'removed', 'removed cases are marked, never deleted');
});
