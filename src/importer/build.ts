import { CASE_SCHEMA_VERSION, type Case, type CaseIssue, canonicalId, slug, sourceHash } from '../cases/schema.ts';
import { cell, type Mapping, mappedColumns } from './mapping.ts';
import { getPath, leafPaths, type Row, type Sheet } from './readers.ts';

// Turns mapped rows into canonical cases: step styles, section paths, priorities, masking, quality checks.

export interface Draft {
  sourceId: string;
  row: number; // 1-based data row of the case's first line, for the report
  sheet: string;
  masked?: number;
  case: Omit<Case, 'status' | 'sourceHash' | 'scope' | 'tags' | 'rules'> & { tags: string[] };
}

const str = (v: unknown): string => (v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)).replace(/\r\n/g, '\n').trim();

// Free-text steps: "1. Do x\n2. Do y" or one step per line.
export function splitNumbered(text: string): { n?: number; text: string }[] {
  const t = text.trim();
  if (!t) return [];
  const numbered = [...t.matchAll(/(?:^|\n)\s*(\d+)[.)]\s+([\s\S]*?)(?=\n\s*\d+[.)]\s+|$)/g)];
  if (numbered.length >= 1 && /^\s*\d+[.)]\s+/.test(t)) return numbered.map((m) => ({ n: Number(m[1]), text: m[2]!.trim().replace(/\s*\n\s*/g, ' ') }));
  return t.split('\n').map((l) => l.replace(/^\s*[-*•]\s+/, '').trim()).filter(Boolean).map((text) => ({ text }));
}

function stepsFrom(row: Row, m: Mapping): Case['steps'] {
  const sep = cell(row, m.map.steps);
  if (Array.isArray(sep) && m.stepFields) {
    return sep
      .map((s) => ({ action: str(getPath(s as Row, m.stepFields!.action)), expected: str(getPath(s as Row, m.stepFields!.expected)) }))
      .filter((s) => s.action || s.expected)
      .map((s) => ({ action: s.action, ...(s.expected ? { expected: s.expected } : {}) }));
  }
  const action = str(sep);
  if (action) {
    const expected = str(cell(row, m.map.expected));
    return [{ action, ...(expected ? { expected } : {}) }];
  }
  const actions = splitNumbered(str(cell(row, m.map.stepsText)));
  const expecteds = splitNumbered(str(cell(row, m.map.expectedText)));
  if (!actions.length) return [];
  const steps: Case['steps'] = actions.map((a) => ({ action: a.text }));
  if (expecteds.length && expecteds.every((e) => e.n !== undefined) && actions.every((a) => a.n !== undefined)) {
    for (const e of expecteds) {
      const i = actions.findIndex((a) => a.n === e.n);
      steps[i >= 0 ? i : steps.length - 1]!.expected = [steps[i >= 0 ? i : steps.length - 1]!.expected, e.text].filter(Boolean).join(' ');
    }
  } else if (expecteds.length) {
    // One expected result for the whole case belongs to the last step.
    steps[steps.length - 1]!.expected = expecteds.map((e) => e.text).join(' ');
  }
  return steps;
}

export function normalizePriority(raw: string, m: Mapping): { value: Case['priority']; known: boolean } {
  const mapped = m.values.priority?.[raw];
  if (mapped) return { value: mapped, known: true };
  const p = raw.toLowerCase();
  if (!p) return { value: 'medium', known: true };
  if (/critical|blocker|highest|urgent|\bp0\b|^4\s*-/.test(p)) return { value: 'critical', known: true };
  if (/high|major|\bp1\b|^3\s*-/.test(p)) return { value: 'high', known: true };
  if (/medium|normal|\bp2\b|^2\s*-/.test(p)) return { value: 'medium', known: true };
  if (/low|minor|trivial|\bp[34]\b|^1\s*-/.test(p)) return { value: 'low', known: true };
  return { value: 'medium', known: false };
}

// ---- Masking (FR-IMP-14, FR-DATA-02) ----

const RESERVED = /@(?:[a-z0-9-]+\.)*(?:example\.(?:com|org|net)|example|test|invalid|localhost)$/i;
const EMAIL = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const CARD = /\b\d(?:[ -]?\d){12,18}\b/g;
const SECRET = /\b(?:ghp|gho|ghs|github_pat)_[A-Za-z0-9_]{20,}\b|\bAKIA[0-9A-Z]{16}\b|\bsk-[A-Za-z0-9_-]{20,}\b|\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
// Well-known card-network test numbers stay readable: they are synthetic by definition.
const TEST_CARDS = new Set(['4111111111111111', '4242424242424242', '5555555555554444', '378282246310005', '4000000000000002', '5105105105105100']);

function luhn(d: string): boolean {
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let x = Number(d[d.length - 1 - i]);
    if (i % 2) x = x * 2 > 9 ? x * 2 - 9 : x * 2;
    sum += x;
  }
  return sum % 10 === 0;
}

export function maskText(text: string): { text: string; count: number } {
  let count = 0;
  const out = text
    .replace(SECRET, () => { count++; return '<masked-secret>'; })
    .replace(EMAIL, (e) => (RESERVED.test(e) ? e : (count++, '<masked-email>')))
    .replace(CARD, (n) => {
      const digits = n.replace(/\D/g, '');
      return luhn(digits) && !TEST_CARDS.has(digits) ? (count++, '<masked-number>') : n;
    });
  return { text: out, count };
}

function maskDeep<T>(value: T, counter: { n: number }): T {
  if (typeof value === 'string') {
    const r = maskText(value);
    counter.n += r.count;
    return r.text as T;
  }
  if (Array.isArray(value)) return value.map((v) => maskDeep(v, counter)) as T;
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, maskDeep(v, counter)])) as T;
  return value;
}

// ---- Quality checks (FR-IMP-07) ----

const VAGUE = /\b(works?( fine| correctly| properly)?|as expected|correctly|properly|appropriate(ly)?|etc\.?|and so on|everything|all good|check (that )?it|verify (that )?it|should be ok)\b/i;
// Placeholders only count in capitals, so a "todo" app or "tbd" in prose is not flagged.
const PLACEHOLDER = /\b(TBD|TODO|FIXME|XXX)\b/;
const COMPOUND = /\b(and then|then)\b|;|\band (click|enter|select|open|go|navigate|verify|check|submit|type|fill|press|choose|add|remove|delete|save|log ?in|log ?out|upload|download)\b/i;

export function qualityIssues(c: Pick<Case, 'steps'>): CaseIssue[] {
  const issues: CaseIssue[] = [];
  if (c.steps.length === 0) {
    issues.push({ code: 'missing-steps', severity: 'blocking', message: 'case has no steps' });
    return issues;
  }
  if (!c.steps.some((s) => s.expected)) issues.push({ code: 'missing-expected', severity: 'blocking', message: 'no step states an expected result' });
  c.steps.forEach((s, i) => {
    const n = i + 1;
    if (VAGUE.test(s.expected ?? '')) issues.push({ code: 'vague-wording', severity: 'blocking', step: n, message: `expected result is vague: "${s.expected}"` });
    if (VAGUE.test(s.action) && s.action.split(/\s+/).length < 6) issues.push({ code: 'vague-wording', severity: 'blocking', step: n, message: `action is vague: "${s.action}"` });
    if (s.action.split(/\s+/).length < 2 || /\?/.test(s.action) || PLACEHOLDER.test(s.action) || PLACEHOLDER.test(s.expected ?? '')) issues.push({ code: 'ambiguous-step', severity: 'blocking', step: n, message: `action is too short or unclear: "${s.action}"` });
    if (COMPOUND.test(s.action)) issues.push({ code: 'compound-step', severity: 'advisory', step: n, message: 'action combines several actions; consider splitting it' });
  });
  return issues;
}

// ---- Rows to drafts ----

export interface BuildResult {
  drafts: Draft[];
  emptyRows: number;
  orphanSteps: number;
  maskedValues: number;
  unmapped: string[];
}

export function buildDrafts(sheets: Sheet[], m: Mapping, inputFile: string): BuildResult {
  const used = mappedColumns(m);
  const drafts: Draft[] = [];
  let emptyRows = 0;
  let orphanSteps = 0;
  const counter = { n: 0 };
  const allColumns = new Set<string>();

  for (const sheet of sheets) {
    if (m.sheets?.length && !m.sheets.includes(sheet.name)) continue;
    const columns = m.format === 'xml' || m.format === 'json' ? leafPaths(sheet.rows) : sheet.columns;
    columns.forEach((c) => allColumns.add(c));
    let current: Draft | undefined;
    sheet.rows.forEach((row, idx) => {
      const id = str(cell(row, m.map.id));
      const title = str(cell(row, m.map.title));
      if (!id && !title) {
        // TestRail "one row per step" layout: a row with only step columns continues the previous case.
        const steps = stepsFrom(row, m);
        if (steps.length && current) current.case.steps.push(...steps);
        else if (steps.length) orphanSteps++;
        else emptyRows++;
        return;
      }
      const sectionRaw = cell(row, m.map.section);
      const section = Array.isArray(sectionRaw) ? sectionRaw.map(str).filter(Boolean) : str(sectionRaw).split(m.sectionSeparator).map((s) => s.trim()).filter(Boolean);
      const extra: Record<string, unknown> = {};
      for (const c of columns) {
        if (used.has(c) || c.startsWith('_')) continue;
        const v = getPath(row, c);
        if (v === undefined || v === '' || v === null) continue;
        extra[c] = m.mask.includes(c) ? '<masked>' : v;
      }
      const prioRaw = str(cell(row, m.map.priority));
      const tags = str(cell(row, m.map.tags)).split(/[,;\s]+/).map((t) => slug(t, 40)).filter((t) => t && t !== 'case');
      current = {
        sourceId: id || title,
        row: idx + 1,
        sheet: sheet.name,
        case: {
          schemaVersion: CASE_SCHEMA_VERSION,
          id: canonicalId(id || slug(title).toUpperCase()),
          title: title || `(untitled ${id})`,
          source: { kind: m.sourceKind, ref: id || title, file: inputFile },
          section,
          priority: normalizePriority(prioRaw, m).value,
          ...(str(cell(row, m.map.type)) ? { type: str(cell(row, m.map.type)) } : {}),
          tags: [...new Set(tags)].sort(),
          preconditions: splitNumbered(str(cell(row, m.map.preconditions))).map((p) => p.text),
          steps: stepsFrom(row, m),
          refs: str(cell(row, m.map.refs)).split(/[,;\s]+/).filter(Boolean),
          extra: { ...(prioRaw && !normalizePriority(prioRaw, m).known ? { priorityRaw: prioRaw } : {}), ...extra },
        },
      };
      drafts.push(current);
    });
  }
  for (const d of drafts) {
    const before = counter.n;
    d.case = maskDeep(d.case, counter);
    d.case.source.file = inputFile;
    if (counter.n > before) d.masked = counter.n - before;
  }
  const unmapped = [...allColumns].filter((c) => !used.has(c) && !c.startsWith('_')).sort();
  return { drafts, emptyRows, orphanSteps, maskedValues: counter.n, unmapped };
}

export function finalize(d: Draft): Case {
  const base = { ...d.case };
  const issues = qualityIssues(base);
  if (base.extra.priorityRaw) issues.push({ code: 'unknown-priority', severity: 'advisory', message: `priority "${String(base.extra.priorityRaw)}" not recognised; set to medium` });
  const masked = d.masked;
  if (masked) issues.push({ code: 'masked-data', severity: 'advisory', message: `${masked} value(s) looking like personal data or secrets were masked` });
  const c: Case = {
    ...base,
    scope: 'functional',
    rules: [],
    status: issues.some((i) => i.severity === 'blocking') ? 'needs-clarification' : 'imported',
    ...(issues.length ? { issues } : {}),
    sourceHash: '',
  };
  c.sourceHash = sourceHash(c);
  return c;
}
