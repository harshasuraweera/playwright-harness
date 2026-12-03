import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { test } from 'node:test';
import { planFromSpec } from '../src/api/generate.ts';
import { importCases } from '../src/importer/import.ts';
import { render } from '../src/render/render.ts';
import { workspace } from './helpers.ts';

// FR-TD-03: the same cases and config produce byte-identical files. The expected output is committed under
// test/golden/; regenerate it deliberately with UPDATE_GOLDEN=1 and review the diff.

const GOLDEN = join(import.meta.dirname, 'golden');
const EXAMPLES = join(import.meta.dirname, '..', 'examples');

function files(dir: string, base = dir, out: Record<string, string> = {}): Record<string, string> {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir).sort()) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) files(p, base, out);
    else out[relative(base, p).replace(/\\/g, '/')] = readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
  }
  return out;
}

async function renderAll(): Promise<Record<string, string>> {
  const root = workspace('todo');
  const app = join(root, 'apps', 'todo');
  cpSync(join(EXAMPLES, 'todomvc', 'testrail-todomvc.csv'), join(app, 'inputs', 'testrail-todomvc.csv'));
  cpSync(join(EXAMPLES, 'todomvc', 'todo.steps.ts'), join(app, 'tests', 'steps', 'todo.steps.ts'));
  cpSync(join(EXAMPLES, 'refapp', 'openapi.yaml'), join(app, 'inputs', 'openapi.yaml'));
  await importCases(root, { app: 'todo', file: 'testrail-todomvc.csv', apply: true, approveMapping: true });
  await planFromSpec(root, 'todo', 'inputs/openapi.yaml');
  const r = await render(root, { app: 'todo', style: 'both' });
  assert.equal(r.status === 'fail', false, JSON.stringify(r.errors ?? r.warnings));
  const out = files(join(app, 'tests'));
  delete out['seed.spec.ts'];
  for (const k of Object.keys(out)) if (k.endsWith('.gitkeep')) delete out[k];
  return out;
}

test('golden: rendered Playwright specs, Gherkin features, BDD adapter and API tests are byte-identical (FR-TD-03)', async () => {
  const first = await renderAll();
  const second = await renderAll();
  assert.deepEqual(second, first, 'two renders from fresh workspaces differ');
  assert.ok(Object.keys(first).some((f) => f.startsWith('e2e/')) && Object.keys(first).some((f) => f.startsWith('features/')) && Object.keys(first).some((f) => f.startsWith('api/')));
  if (process.env.UPDATE_GOLDEN) {
    rmSync(GOLDEN, { recursive: true, force: true });
    for (const [f, text] of Object.entries(first)) {
      mkdirSync(dirname(join(GOLDEN, f)), { recursive: true });
      writeFileSync(join(GOLDEN, f), text);
    }
    return;
  }
  const expected = files(GOLDEN);
  assert.ok(Object.keys(expected).length, 'no golden files; run with UPDATE_GOLDEN=1 once and commit test/golden/');
  assert.deepEqual(Object.keys(first).sort(), Object.keys(expected).sort(), 'rendered file set changed');
  for (const f of Object.keys(expected)) assert.equal(first[f], expected[f], `${f} differs from test/golden/${f}`);
});
