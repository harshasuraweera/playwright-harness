import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { computeImpact, globToRegExp } from '../src/commands/impact.ts';
import { loadAppConfig } from '../src/config/load.ts';
import { CORE_PACKAGE, LEGACY_CORE_PACKAGE } from '../src/core/paths.ts';
import { scrubDir } from '../src/core/scrub.ts';
import { isZip, unzip, zip } from '../src/core/zip.ts';
import { createdAt, seed } from '../src/data/data.ts';
import { uniqueName } from '../src/data-runtime.ts';
import { importCases } from '../src/importer/import.ts';
import { isPristine, rehash } from '../src/render/render.ts';
import { upgrade } from '../src/upgrade/upgrade.ts';
import { workspace } from './helpers.ts';

const SECRET = 'qehFAKEsecretValue42';

function containsAnywhere(dir: string, needle: string): string[] {
  const hits: string[] = [];
  const scan = (name: string, buf: Buffer) => {
    if (isZip(buf)) { for (const e of unzip(buf)) scan(`${name}!${e.name}`, e.data); return; }
    const t = buf.toString('utf8');
    if (t.includes(needle)) hits.push(name);
    const m = /data:application\/zip;base64,([A-Za-z0-9+/=]+)/.exec(t);
    if (m) scan(`${name}!embedded`, Buffer.from(m[1]!, 'base64'));
  };
  const walk = (d: string) => { for (const e of readdirSync(d)) { const p = join(d, e); if (statSync(p).isDirectory()) walk(p); else scan(p, readFileSync(p)); } };
  walk(dir);
  return hits;
}

test('AC-11: secrets are scrubbed from traces inside blobs, HAR, the HTML report and results', () => {
  const dir = join(workspace(), 'run');
  mkdirSync(join(dir, 'report'), { recursive: true });
  const network = JSON.stringify({ request: { headers: [{ name: 'authorization', value: `Bearer ${SECRET}` }, { name: 'cookie', value: `sid=${SECRET}` }] } });
  const trace = zip([{ name: 'test.network', data: Buffer.from(network) }, { name: 'test.trace', data: Buffer.from(`{"error":"failed with ${SECRET}"}`) }]);
  writeFileSync(join(dir, 'blob.zip'), zip([{ name: 'resources/trace.zip', data: trace }, { name: 'report.jsonl', data: Buffer.from(`{"stdout":"${SECRET}"}`) }]));
  writeFileSync(join(dir, 'network.har'), JSON.stringify({ log: { entries: [{ request: { headers: [{ name: 'Cookie', value: 'other=1' }] }, response: { content: { text: SECRET } } }] } }));
  writeFileSync(join(dir, 'results.json'), JSON.stringify({ error: `expected ${SECRET}` }));
  const embedded = zip([{ name: 'report.json', data: Buffer.from(`{"msg":"${SECRET}"}`) }]).toString('base64');
  writeFileSync(join(dir, 'report', 'index.html'), `<script>window.playwrightReportBase64 = "data:application/zip;base64,${embedded}";</script>`);
  assert.ok(containsAnywhere(dir, SECRET).length >= 5);
  const stats = scrubDir(dir, [SECRET]);
  assert.deepEqual(containsAnywhere(dir, SECRET), []);
  assert.ok(stats.replacements >= 5 && stats.files >= 4);
  assert.match(readFileSync(join(dir, 'network.har'), 'utf8'), /"Cookie","value":"\[REDACTED\]"/);
  assert.equal(scrubDir(dir, [SECRET]).files, 0, 'a second scrub changes nothing');
});

test('scrubbing keeps structured files valid: a timestamp that passes the Luhn check is not masked', () => {
  const luhn = (s: string) => [...s].reverse().reduce((n, ch, i) => { let d = Number(ch); if (i % 2) d = d * 2 > 9 ? d * 2 - 9 : d * 2; return n + d; }, 0) % 10 === 0;
  let ts = 1764744000000;
  while (!luhn(String(ts))) ts++;
  const dir = join(workspace(), 'run2');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'results.json'), JSON.stringify({ startTime: ts, error: `Bearer abcdefgh12345678 and ${SECRET}` }));
  scrubDir(dir, [SECRET]);
  const parsed = JSON.parse(readFileSync(join(dir, 'results.json'), 'utf8'));
  assert.equal(parsed.startTime, ts);
  assert.doesNotMatch(parsed.error, new RegExp(SECRET));
  assert.doesNotMatch(parsed.error, /abcdefgh12345678/);
});

test('test data: unique names carry the run and their age; changes are refused in production', async () => {
  process.env.QEH_RUN_ID = '20261203T064149Z-e812';
  const n = uniqueName('My Order', { workerIndex: 2 });
  assert.match(n, /^qeh-20261203T064149Z-e812-w2-my-order-\d+$/);
  assert.equal(createdAt(n)!.toISOString(), '2026-12-03T06:41:49.000Z');
  assert.equal(createdAt('Shopping list'), undefined);
  delete process.env.QEH_RUN_ID;
  const root = workspace();
  writeFileSync(join(root, 'apps', 'shop', 'app.config.ts'), "import { defineApp } from '@harshasuraweera/playwright-harness';\nexport default defineApp({ name: 'shop', environments: { prod: { baseUrl: 'https://shop.example/', class: 'production' } } });\n");
  const r = await seed(root, 'shop', 'reset');
  assert.equal(r.status, 'fail');
  assert.match(r.errors![0]!, /refused in prod/);
});

test('upgrade: migrates an old layout, protects edits, and a second run is a no-op (NFR-MNT-01)', async () => {
  const root = workspace();
  // Simulate a workspace from an older harness: no lock, old agent location, missing ignore lines and folders.
  const lock = join(root, 'qeh.lock.json');
  writeFileSync(lock, JSON.stringify({ harness: '0.0.9', configSchema: 1, files: {} }));
  mkdirSync(join(root, '.claude', 'agents'), { recursive: true });
  writeFileSync(join(root, '.claude', 'agents', 'playwright-test-healer.md'), '---\nname: playwright-test-healer\n---\n');
  writeFileSync(join(root, '.gitignore'), 'node_modules/\n.env\n');
  appendFileSync(join(root, 'apps', 'shop', 'playwright.config.ts'), '\n// team tweak\n');
  const dry = await upgrade(root, true);
  assert.ok(dry.checks!.some((c) => c.id === 'agents-moved'));
  assert.ok(existsSync(join(root, '.claude', 'agents', 'playwright-test-healer.md')), 'dry run changes nothing');
  const first = await upgrade(root, false);
  assert.ok(existsSync(join(root, 'knowledge', 'agents', 'playwright', 'playwright-test-healer.md')));
  assert.match(readFileSync(join(root, '.gitignore'), 'utf8'), /\.features-gen\//);
  assert.match(readFileSync(join(root, 'apps', 'shop', 'playwright.config.ts'), 'utf8'), /team tweak/, 'an edited file is never overwritten');
  assert.ok(existsSync(join(root, '.qeh', 'upgrade', 'apps', 'shop', 'playwright.config.ts')));
  assert.equal(JSON.parse(readFileSync(lock, 'utf8')).harness, (first.data as { to: string }).to);
  const second = await upgrade(root, false);
  assert.deepEqual(second.checks!.filter((c) => c.status === 'ok' && c.id !== 'agents').map((c) => c.id), []);
});

test('upgrade: moves a workspace from @qeh/core to the published package name, keeping generated files pristine', async () => {
  const root = workspace();
  const NEW = CORE_PACKAGE;
  const OLD = LEGACY_CORE_PACKAGE;
  const legacy = (f: string) => writeFileSync(join(root, f), readFileSync(join(root, f), 'utf8').split(NEW).join(OLD));
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  delete pkg.devDependencies[NEW];
  pkg.devDependencies[OLD] = 'file:../qeh-core-1.0.0.tgz';
  writeFileSync(join(root, 'package.json'), JSON.stringify(pkg, null, 2));
  for (const f of ['qe.config.ts', 'apps/shop/app.config.ts', 'apps/shop/playwright.config.ts', '.claude/settings.json', '.mcp.json', 'CLAUDE.md']) legacy(f);
  // A rendered spec from before the rename: same body with the old import, re-stamped so it is pristine.
  const golden = readFileSync(join(import.meta.dirname, 'golden', 'api', 'account', 'TC-API-GET-ME-HAPPY-get-me-succeeds-with-a-valid-request.spec.ts'), 'utf8');
  const spec = join(root, 'apps', 'shop', 'tests', 'api', 'get-me.spec.ts');
  writeFileSync(spec, rehash(golden.split(NEW).join(OLD)));
  assert.ok(isPristine(readFileSync(spec, 'utf8')));

  const dry = await upgrade(root, true);
  assert.ok(dry.checks!.some((c) => c.id === 'package-rename'));
  assert.match(readFileSync(spec, 'utf8'), /@qeh\/core\/api/, 'dry run changes nothing');

  await upgrade(root, false);
  const after = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).devDependencies;
  assert.equal(after[OLD], undefined);
  assert.match(after[NEW], /^file:/, 'an old tarball moves to the running harness');
  assert.equal(readFileSync(spec, 'utf8'), golden, 'a migrated generated file equals a fresh render');
  for (const f of ['qe.config.ts', 'apps/shop/app.config.ts', 'apps/shop/playwright.config.ts', '.claude/settings.json', '.mcp.json', 'CLAUDE.md']) {
    assert.ok(!readFileSync(join(root, f), 'utf8').includes(OLD), `${f} still names ${OLD}`);
  }
  const hooks = JSON.stringify(JSON.parse(readFileSync(join(root, '.claude', 'settings.json'), 'utf8')).hooks);
  assert.equal(hooks.split('hook log').length - 1, 1, 'renamed hook commands are not added a second time');
  const second = await upgrade(root, false);
  assert.ok(!second.checks!.some((c) => c.id === 'package-rename'), 'a second run is a no-op');
});

test('impact: globs and changed files map to the affected cases (FR-EXE-06)', async () => {
  assert.ok(globToRegExp('src/cart/**').test('src/cart/a/b.ts'));
  assert.ok(globToRegExp('src/*.ts').test('src/x.ts') && !globToRegExp('src/*.ts').test('src/a/x.ts'));
  const root = workspace('todo');
  const git = (...a: string[]) => spawnSync('git', a, { cwd: root, encoding: 'utf8' });
  const app = join(root, 'apps', 'todo');
  cpSync(join(import.meta.dirname, '..', 'examples', 'todomvc', 'testrail-todomvc.csv'), join(app, 'inputs', 'testrail-todomvc.csv'));
  cpSync(join(import.meta.dirname, '..', 'examples', 'todomvc', 'todo.steps.ts'), join(app, 'tests', 'steps', 'todo.steps.ts'));
  writeFileSync(join(app, 'tests', 'steps', 'other.steps.ts'), "import { defineStep } from '@harshasuraweera/playwright-harness/steps';\nexport const x = defineStep('Unused step', async ({ page }) => { await page.goto('/'); });\n");
  await importCases(root, { app: 'todo', file: 'testrail-todomvc.csv', apply: true, approveMapping: true });
  git('add', '-A'); git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'base'); git('branch', 'base');
  const cfg = await loadAppConfig(root, 'todo');
  assert.deepEqual(computeImpact(root, cfg, 'base').cases, [], 'no change, no extra cases');
  const caseFile = readdirSync(join(app, 'cases', 'testrail-todomvc', 'todos', 'editing')).find((f) => f.startsWith('TC-105'))!;
  appendFileSync(join(app, 'cases', 'testrail-todomvc', 'todos', 'editing', caseFile), '');
  writeFileSync(join(app, 'cases', 'testrail-todomvc', 'todos', 'editing', caseFile), readFileSync(join(app, 'cases', 'testrail-todomvc', 'todos', 'editing', caseFile), 'utf8').replace('title: Rename a todo', 'title: Rename a todo item'));
  appendFileSync(join(app, 'tests', 'steps', 'other.steps.ts'), '// touched\n');
  const i = computeImpact(root, cfg, 'base');
  assert.deepEqual(i.cases, ['TC-105'], 'the changed case only; the unused step file affects nothing');
  assert.equal(i.broad, false);
  appendFileSync(join(app, 'tests', 'steps', 'todo.steps.ts'), '// touched\n');
  assert.deepEqual(computeImpact(root, cfg, 'base').cases, ['TC-101', 'TC-102', 'TC-103', 'TC-104', 'TC-105', 'TC-106']);
  appendFileSync(join(app, 'app.config.ts'), '\n');
  assert.equal(computeImpact(root, cfg, 'base').broad, true);
});
