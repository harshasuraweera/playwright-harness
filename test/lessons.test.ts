import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addLesson, lessonsContext, loadLessons } from '../src/commands/lessons.ts';
import { isProtected, preEditHook, protectedShellTarget } from '../src/commands/hook.ts';
import { workspace } from './helpers.ts';

test('lessons: added with IDs and scope, duplicates kept once, filtered per agent', () => {
  const root = workspace();
  assert.equal(addLesson(root, 'Use getByTestId for the cart badge', 'qe-generator', '2026-12-03').data!.id, 'L-1');
  assert.equal(addLesson(root, 'Ask before running discovery on staging').data!.id, 'L-2');
  assert.equal(addLesson(root, 'use getbytestid for the cart badge').status, 'warn');
  assert.equal(loadLessons(root).length, 2);
  assert.match(lessonsContext(root, 'qe-healer'), /L-2/);
  assert.doesNotMatch(lessonsContext(root, 'qe-healer'), /L-1/);
  assert.equal(addLesson(root, '  ').status, 'fail');
});

test('harness files are protected from agent edits, test code is not', () => {
  const root = workspace();
  for (const f of ['.claude/agents/qe-healer.md', '.claude/skills/x/SKILL.md', '.claude/settings.json', 'CLAUDE.md', 'lessons.md', 'qe.config.ts', 'apps/shop/app.config.ts', 'knowledge/playwright/x.md']) assert.ok(isProtected(root, f), f);
  for (const f of ['apps/shop/tests/steps/cart.steps.ts', 'apps/shop/cases/smoke/C-1.case.yaml']) assert.ok(!isProtected(root, f), f);
  const origWrite = process.stderr.write.bind(process.stderr);
  process.stderr.write = (() => true) as typeof process.stderr.write;
  try {
    assert.equal(preEditHook(root, { tool_input: { file_path: `${root}/.claude/agents/qe-healer.md` } }), 2);
  } finally {
    process.stderr.write = origWrite;
  }
  assert.equal(preEditHook(root, { tool_input: { file_path: 'apps/shop/tests/a.spec.ts' } }), 0);
  assert.equal(protectedShellTarget(root, 'echo x >> CLAUDE.md'), 'CLAUDE.md');
  assert.equal(protectedShellTarget(root, 'rm -rf .claude/agents/qe-x.md'), '.claude/agents/qe-x.md');
  assert.equal(protectedShellTarget(root, "sed -i 's/a/b/' qe.config.ts"), 'qe.config.ts');
  assert.equal(protectedShellTarget(root, 'cat CLAUDE.md | grep rule'), undefined);
  assert.equal(protectedShellTarget(root, 'npx qeh lessons add "x"'), undefined);
});
