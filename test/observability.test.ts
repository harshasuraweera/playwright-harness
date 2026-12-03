import assert from 'node:assert/strict';
import { cpSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { logPrimitive, logToolCall } from '../src/core/log.ts';
import { importCases } from '../src/importer/import.ts';
import { gherkinKeywords, render } from '../src/render/render.ts';
import { zapFindings } from '../src/scopes/security.ts';
import { workspace } from './helpers.ts';

test('Gherkin keywords come from the Cucumber dialect table (FR-TD-04)', () => {
  assert.deepEqual(gherkinKeywords('en'), { feature: 'Feature', scenario: 'Scenario', given: 'Given', when: 'When', then: 'Then', and: 'And' });
  const de = gherkinKeywords('de');
  assert.equal(de.feature, 'Funktionalität');
  assert.equal(de.scenario, 'Szenario');
  assert.equal(de.given, 'Angenommen');
  assert.equal(gherkinKeywords('fr').when, 'Quand');
  assert.throws(() => gherkinKeywords('xx'), /unknown Gherkin language/);
});

test('German features carry the language header first and a named lock reaches the spec (FR-EXE-02)', async () => {
  const root = workspace('todo');
  const app = join(root, 'apps', 'todo');
  cpSync(join(import.meta.dirname, '..', 'examples', 'todomvc', 'testrail-todomvc.csv'), join(app, 'inputs', 'testrail-todomvc.csv'));
  cpSync(join(import.meta.dirname, '..', 'examples', 'todomvc', 'todo.steps.ts'), join(app, 'tests', 'steps', 'todo.steps.ts'));
  writeFileSync(join(app, 'app.config.ts'), readFileSync(join(app, 'app.config.ts'), 'utf8').replace("  roles: {", "  gherkin: { language: 'de' },\n  roles: {"));
  await importCases(root, { app: 'todo', file: 'testrail-todomvc.csv', apply: true, approveMapping: true });
  const dir = join(app, 'cases', 'testrail-todomvc', 'todos', 'filters');
  const f = join(dir, readdirSync(dir).find((x) => x.startsWith('TC-104'))!);
  writeFileSync(f, readFileSync(f, 'utf8').replace(/^steps:/m, 'data:\n  lock: todo-storage\nsteps:'));
  const r = await render(root, { app: 'todo', style: 'both' });
  assert.notEqual(r.status, 'fail');
  const feature = readFileSync(join(app, 'tests', 'features', 'testrail-todomvc', 'todos', 'filters', readdirSync(join(app, 'tests', 'features', 'testrail-todomvc', 'todos', 'filters')).find((x) => x.startsWith('TC-104'))!), 'utf8');
  assert.match(feature, /^# language: de\n# qeh:generated case=TC-104/);
  assert.match(feature, /\n {4}Angenommen The todo app is open\n {4}Wenn Add the todo "Old task"\n {4}Und Mark/);
  const spec = readFileSync(join(app, 'tests', 'e2e', 'testrail-todomvc', 'todos', 'filters', readdirSync(join(app, 'tests', 'e2e', 'testrail-todomvc', 'todos', 'filters')).find((x) => x.startsWith('TC-104'))!), 'utf8');
  assert.match(spec, /annotation: \[[^\]]*\], lock: "todo-storage" \}/);
  const again = await render(root, { app: 'todo', style: 'both' });
  assert.equal(again.data!.written.length, 0, 'non-English features are recognised as generated and stay byte-identical');
});

test('ZAP report alerts become findings with risk, CWE and an example instance (FR-SEC-05)', () => {
  const report = { site: [{ '@name': 'http://shop.example', alerts: [
    { pluginid: '10038', alert: 'Content Security Policy (CSP) Header Not Set', riskcode: '2', cweid: '693', wascid: '15', count: '3', solution: '<p>Set the header.</p>', instances: [{ uri: 'http://shop.example/cart', method: 'GET' }] },
    { pluginid: '10096', alert: 'Timestamp Disclosure', riskcode: '0', cweid: '-1', instances: [] },
  ] }] };
  const f = zapFindings(report);
  assert.equal(f.length, 2);
  assert.deepEqual([f[0]!.severity, f[0]!.page, f[0]!.standard], ['medium', '/cart', 'ZAP 10038; CWE-693; WASC-15']);
  assert.match(f[0]!.detail!, /3 instance\(s\), e\.g\. GET http:\/\/shop\.example\/cart\. Set the header\./);
  assert.equal(f[1]!.severity, 'info');
});

test('structured logs: one redacted JSON line per primitive and per tool call (NFR-OBS-01)', () => {
  const root = workspace();
  logPrimitive(root, { primitive: 'run', status: 'fail', checks: [{ id: 'G3', status: 'fail', message: 'x' }], errors: ['token ghp_abcdefghijklmnopqrstuvwxyz0123'] }, 1234, ['run', '--app', 'shop']);
  logToolCall(root, { session_id: 's1', tool_name: 'Bash', tool_input: { command: 'curl -H "Authorization: Bearer abcdefghijkl12345"' } });
  const dir = join(root, '.qeh', 'logs');
  const prim = readFileSync(join(dir, readdirSync(dir).find((x) => x.startsWith('qeh-'))!), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual([prim[0].primitive, prim[0].status, prim[0].durationMs, prim[0].failed], ['run', 'fail', 1234, ['G3']]);
  assert.doesNotMatch(JSON.stringify(prim), /ghp_/);
  const agent = JSON.parse(readFileSync(join(dir, readdirSync(dir).find((x) => x.startsWith('agent-'))!), 'utf8').trim());
  assert.equal(agent.tool, 'Bash');
  assert.doesNotMatch(agent.target, /abcdefghijkl12345/);
});
