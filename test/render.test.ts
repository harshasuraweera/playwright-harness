import assert from 'node:assert/strict';
import { cpSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { isPristine, withHash } from '../src/render/render.ts';
import { normalizeStepText } from '../src/render/steps.ts';
import { renderTemplate } from '../src/render/template.ts';

test('templates: variables, nested each/if/else, standalone block lines vanish', () => {
  const tpl = 'A {{x}}\n{{#each items}}\n- {{name}}{{#if flag}} *{{/if}}\n{{/each}}\n{{#if none}}\nyes\n{{else}}\nno\n{{/if}}\n';
  assert.equal(renderTemplate(tpl, { x: 1, items: [{ name: 'a', flag: true }, { name: 'b', flag: false }], none: [] }), 'A 1\n- a *\n- b\nno\n');
  assert.throws(() => renderTemplate('{{missing}}', {}), /unknown variable/);
  assert.throws(() => renderTemplate('{{#if a}}x', { a: 1 }), /unclosed/);
});

test('generated files carry a body hash; edits and the manual-edit tag make them non-pristine', () => {
  const text = withHash('// qeh:generated case=TC-1 hash=__QEH_HASH__\n// Hand-edited tests must carry the manual-edit tag.\ntest("x", { tag: ["@TC-1"] });\n');
  assert.equal(isPristine(text), true);
  assert.equal(isPristine(text + '// tweak\n'), false);
  assert.equal(isPristine(text.replace('"@TC-1"', '"@TC-1","@manual-edit"')), false);
  assert.equal(isPristine('# qeh:generated hash=0000000000000000\n@TC-1 @manual-edit\nFeature: x\n'), false);
});

test('step text normalisation is shared by both styles', () => {
  assert.equal(normalizeStepText('  When   Add the todo "x".  '), 'Add the todo "x"');
  assert.equal(normalizeStepText('And then wait'), 'then wait');
});

// AC-03 end to end: QEH_IT_WORKSPACE is a workspace created by "qeh init" (installed, with a knowledge base).
const ws = process.env.QEH_IT_WORKSPACE;
test('AC-03: TodoMVC cases render as Playwright and Gherkin, deterministically, and both compile', { skip: !ws && 'set QEH_IT_WORKSPACE' }, async () => {
  const { scaffoldApp } = await import('../src/commands/init.ts');
  const { importCases } = await import('../src/importer/import.ts');
  const { render } = await import('../src/render/render.ts');
  const { compileIssues } = await import('../src/commands/gate.ts');
  const app = 'qeh-it-todo';
  const appDir = join(ws!, 'apps', app);
  rmSync(appDir, { recursive: true, force: true });
  try {
    scaffoldApp(ws!, { app, url: 'https://demo.playwright.dev/todomvc/', envName: 'demo', envClass: 'non-prod', style: 'both', force: false });
    const examples = join(import.meta.dirname, '..', 'examples', 'todomvc');
    cpSync(join(examples, 'testrail-todomvc.csv'), join(appDir, 'inputs', 'testrail-todomvc.csv'));
    cpSync(join(examples, 'todo.steps.ts'), join(appDir, 'tests', 'steps', 'todo.steps.ts'));
    const imp = await importCases(ws!, { app, file: 'testrail-todomvc.csv', apply: true, approveMapping: true });
    assert.equal(imp.data!.counts.cases, 7);
    assert.deepEqual(imp.data!.clarification.map((c) => c.id), ['TC-107']);

    const first = await render(ws!, { app, style: 'both' });
    assert.equal(first.status, 'ok', JSON.stringify(first.warnings));
    assert.equal(first.data!.rendered, 6);
    assert.equal(first.data!.fixme, 0);
    const spec = readFileSync(join(appDir, 'tests', 'e2e', 'testrail-todomvc', 'todos', 'basics', 'TC-101-add-todos.spec.ts'), 'utf8');
    const feature = readFileSync(join(appDir, 'tests', 'features', 'testrail-todomvc', 'todos', 'basics', 'TC-101-add-todos.feature'), 'utf8');
    assert.match(spec, /await addTodo\.fn\(\{ page \}, "Buy milk"\)/);
    assert.match(feature, /When Add the todo "Buy milk"\n {4}Then The list shows "Buy milk"/);

    const again = await render(ws!, { app, style: 'both' });
    assert.equal(again.data!.written.length, 0, 'byte-identical re-render (FR-TD-03)');
    assert.deepEqual(compileIssues(ws!, { app }), [], 'rendered specs and step library compile (G1, G9)');

    // Switching style is a config change: specs go, features stay, case files are untouched.
    const caseText = readFileSync(join(appDir, 'cases', 'testrail-todomvc', 'todos', 'basics', 'TC-101-add-todos.case.yaml'), 'utf8');
    const switched = await render(ws!, { app, style: 'gherkin' });
    assert.equal(switched.data!.removed.length, 6);
    assert.ok(!existsSync(join(appDir, 'tests', 'e2e', 'testrail-todomvc', 'todos', 'basics', 'TC-101-add-todos.spec.ts')));
    assert.equal(readFileSync(join(appDir, 'cases', 'testrail-todomvc', 'todos', 'basics', 'TC-101-add-todos.case.yaml'), 'utf8'), caseText);
  } finally {
    rmSync(appDir, { recursive: true, force: true });
  }
});
