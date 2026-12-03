import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PrimitiveResult } from '../core/result.ts';

// Lessons: corrections the person gave in chat, kept in lessons.md so every session and agent reuses them.
// Agents may only append through "qeh lessons add"; the file itself is protected from direct edits.

export const LESSONS = 'lessons.md';
const HEADER = '# Workspace lessons\n\nCorrections the team gave the agents. Every agent reads these before acting; they override the agent\'s own approach but never the golden rules in CLAUDE.md. Recorded with `npx qeh lessons add`; edit or remove entries by hand.\n\n';

export interface Lesson { id: string; date: string; scope: string; text: string }

export function loadLessons(root: string): Lesson[] {
  const file = join(root, LESSONS);
  if (!existsSync(file)) return [];
  const out: Lesson[] = [];
  for (const m of readFileSync(file, 'utf8').matchAll(/^- \[(L-\d+)\] (\d{4}-\d{2}-\d{2}) \(([^)]+)\): (.+)$/gm)) out.push({ id: m[1]!, date: m[2]!, scope: m[3]!, text: m[4]! });
  return out;
}

export function addLesson(root: string, text: string, scope = 'all', today = new Date().toISOString().slice(0, 10)): PrimitiveResult<Lesson> {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return { primitive: 'lessons add', status: 'fail', errors: ['lesson text is empty'] };
  const existing = loadLessons(root);
  const dup = existing.find((l) => l.text.toLowerCase() === clean.toLowerCase());
  if (dup) return { primitive: 'lessons add', status: 'warn', data: dup, warnings: [`already recorded as ${dup.id}`] };
  const next = Math.max(0, ...existing.map((l) => Number(l.id.slice(2)))) + 1;
  const lesson: Lesson = { id: `L-${next}`, date: today, scope, text: clean };
  const file = join(root, LESSONS);
  if (!existsSync(file)) writeFileSync(file, HEADER);
  appendFileSync(file, `- [${lesson.id}] ${lesson.date} (${lesson.scope}): ${lesson.text}\n`);
  return { primitive: 'lessons add', status: 'ok', data: lesson, artifacts: [LESSONS] };
}

// Context text for a session or agent: the lessons that apply to it.
export function lessonsContext(root: string, agent?: string): string {
  const list = loadLessons(root).filter((l) => l.scope === 'all' || !agent || l.scope.split(/,\s*/).includes(agent));
  if (!list.length) return '';
  return `Workspace lessons (corrections from the team; follow them):\n${list.map((l) => `- ${l.id}: ${l.text}`).join('\n')}\n`;
}
