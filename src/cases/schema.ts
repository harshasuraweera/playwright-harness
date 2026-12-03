import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import YAML from 'yaml';
import { z } from 'zod';
import { sha256 } from '../core/fsutil.ts';

// Canonical test case (section 6): the neutral, versioned source of truth that every renderer reads.
export const CASE_SCHEMA_VERSION = 1;

export const Priority = z.enum(['critical', 'high', 'medium', 'low']);
export const Scope = z.enum(['functional', 'api', 'a11y', 'perf', 'compat', 'security', 'visual']);
export const Technique = z.enum(['equivalence', 'boundary', 'decision-table', 'state-transition', 'pairwise', 'error-guessing']);
// proposed: written by an agent (planner, discovery) and waiting for human approval; never rendered.
export const CaseStatus = z.enum(['proposed', 'imported', 'needs-clarification', 'approved', 'manual-only', 'removed']);

const Step = z.strictObject({ action: z.string().min(1), expected: z.string().optional() });
const Issue = z.strictObject({
  code: z.enum(['missing-steps', 'missing-expected', 'vague-wording', 'compound-step', 'ambiguous-step', 'masked-data', 'unknown-priority']),
  severity: z.enum(['blocking', 'advisory']),
  step: z.number().int().optional(),
  message: z.string(),
});

export const CanonicalCase = z.strictObject({
  schemaVersion: z.literal(CASE_SCHEMA_VERSION),
  id: z.string().regex(/^TC-[A-Z0-9][A-Z0-9-]*$/, 'case IDs look like TC-1042'),
  title: z.string().min(1),
  source: z.strictObject({ kind: z.string(), ref: z.string(), file: z.string().optional() }),
  section: z.array(z.string()),
  scope: Scope,
  priority: Priority,
  type: z.string().optional(),
  tags: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'tags are lower-case words without @')),
  preconditions: z.array(z.string()),
  data: z.record(z.string(), z.unknown()).optional(),
  steps: z.array(Step),
  technique: Technique.optional(),
  rules: z.array(z.string().regex(/^BR-\d+$/)),
  refs: z.array(z.string()),
  status: CaseStatus,
  automation: z.strictObject({ manualOnly: z.string() }).optional(),
  issues: z.array(Issue).optional(),
  extra: z.record(z.string(), z.unknown()),
  sourceHash: z.string(),
});

export type Case = z.infer<typeof CanonicalCase>;
export type CaseIssue = z.infer<typeof Issue>;

// Fields owned by the source export; everything else is owned locally and survives re-import.
export const SOURCE_FIELDS = ['title', 'source', 'section', 'priority', 'type', 'preconditions', 'steps', 'refs', 'extra'] as const;

export function sourceHash(c: Pick<Case, (typeof SOURCE_FIELDS)[number]>): string {
  const picked = Object.fromEntries(SOURCE_FIELDS.map((k) => [k, c[k] ?? null]));
  return sha256(JSON.stringify(picked)).slice(0, 16);
}

// Stable canonical ID derived from the source ID (FR-IMP-09): C1042 or 1042 -> TC-1042.
export function canonicalId(sourceId: string): string {
  const s = sourceId.trim();
  const numeric = /^(?:C|TC-?)?(\d+)$/i.exec(s);
  if (numeric) return `TC-${Number(numeric[1])}`;
  const cleaned = s.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return `TC-${cleaned || 'UNKNOWN'}`;
}

export function slug(text: string, max = 60): string {
  const s = text.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return (s.slice(0, max).replace(/-+$/, '') || 'case');
}

export function casePath(c: Pick<Case, 'id' | 'title' | 'section'>, suite: string): string {
  return join(suite, ...c.section.map((s) => slug(s, 40)), `${c.id}-${slug(c.title)}.case.yaml`);
}

// Key order is fixed and folding disabled so the same case always serialises byte-identically.
const ORDER: (keyof Case)[] = ['schemaVersion', 'id', 'title', 'source', 'section', 'scope', 'priority', 'type', 'tags', 'preconditions', 'data', 'steps', 'technique', 'rules', 'refs', 'status', 'automation', 'issues', 'extra', 'sourceHash'];

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys((v as Record<string, unknown>)[k])]));
  return v;
}

export function serializeCase(c: Case): string {
  const ordered: Record<string, unknown> = {};
  for (const k of ORDER) {
    const v = c[k];
    if (v === undefined) continue;
    ordered[k] = k === 'extra' || k === 'data' ? sortKeys(v) : v;
  }
  return YAML.stringify(ordered, { lineWidth: 0, minContentWidth: 0 });
}

export function parseCase(text: string, file: string): Case {
  const parsed = CanonicalCase.safeParse(YAML.parse(text));
  if (!parsed.success) throw new Error(`${file}: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

export interface CaseFile {
  path: string; // relative to the cases root
  case: Case;
}

export function loadCases(casesRoot: string, suite?: string): { cases: CaseFile[]; errors: string[] } {
  const cases: CaseFile[] = [];
  const errors: string[] = [];
  const start = suite ? join(casesRoot, suite) : casesRoot;
  const walk = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.case.yaml')) {
        const rel = relative(casesRoot, p).replace(/\\/g, '/');
        try {
          cases.push({ path: rel, case: parseCase(readFileSync(p, 'utf8'), rel) });
        } catch (err) {
          errors.push((err as Error).message);
        }
      }
    }
  };
  walk(start);
  cases.sort((a, b) => a.path.localeCompare(b.path));
  return { cases, errors };
}
