import YAML from 'yaml';
import { z } from 'zod';
import { type Format, getPath, type Row, type Sheet } from './readers.ts';

// Field mapping from an export's columns (or XML/JSON paths) to canonical fields (FR-IMP-03).

export const FIELDS = ['id', 'title', 'section', 'priority', 'type', 'preconditions', 'steps', 'expected', 'stepsText', 'expectedText', 'refs', 'tags'] as const;
export type Field = (typeof FIELDS)[number];

export const MappingFile = z.strictObject({
  preset: z.string(),
  approved: z.boolean(),
  format: z.enum(['csv', 'xlsx', 'xml', 'json']),
  sheets: z.array(z.string()).optional(),
  sourceKind: z.string(),
  map: z.partialRecord(z.enum(FIELDS), z.string()),
  stepFields: z.strictObject({ action: z.string(), expected: z.string() }).optional(),
  sectionSeparator: z.string(),
  values: z.strictObject({ priority: z.record(z.string(), z.enum(['critical', 'high', 'medium', 'low'])).optional() }),
  mask: z.array(z.string()),
});
export type Mapping = z.infer<typeof MappingFile>;

const TESTRAIL_COLUMNS: Partial<Record<Field, string[]>> = {
  id: ['ID'],
  title: ['Title'],
  section: ['Section Hierarchy', 'Section'],
  priority: ['Priority'],
  type: ['Type'],
  preconditions: ['Preconditions'],
  steps: ['Steps (Step)'],
  expected: ['Steps (Expected Result)'],
  stepsText: ['Steps'],
  expectedText: ['Expected Result'],
  refs: ['References'],
};

const GENERIC_SYNONYMS: Record<Field, string[]> = {
  id: ['id', 'case id', 'test id', 'test case id', 'tc id', 'key', 'issue key'],
  title: ['title', 'name', 'summary', 'test case', 'test case name', 'scenario'],
  section: ['section', 'section hierarchy', 'folder', 'module', 'feature', 'component', 'area', 'suite'],
  priority: ['priority', 'severity'],
  type: ['type', 'test type', 'category'],
  preconditions: ['preconditions', 'precondition', 'pre-conditions', 'prerequisites', 'setup'],
  steps: ['step', 'action', 'steps (step)', 'test step'],
  expected: ['expected', 'expected result', 'expected results', 'steps (expected result)'],
  stepsText: ['steps', 'test steps', 'description'],
  expectedText: ['expected outcome', 'overall expected result'],
  refs: ['references', 'refs', 'requirement', 'requirements', 'jira', 'story', 'links'],
  tags: ['tags', 'labels', 'keywords'],
};

// Personal-data columns that TestRail exports; values are masked, the column is kept (FR-DATA-02).
const PERSONAL_COLUMNS = ['Created By', 'Updated By', 'Assigned To', 'Owner', 'Author'];

export interface Detection {
  preset: string;
  mapping: Mapping;
  confidence: 'high' | 'medium' | 'low';
}

function pick(columns: string[], candidates: string[], used: Set<string>): string | undefined {
  const lower = new Map(columns.map((c) => [c.toLowerCase().trim(), c]));
  for (const cand of candidates) {
    const hit = lower.get(cand.toLowerCase());
    if (hit && !used.has(hit)) { used.add(hit); return hit; }
  }
  return undefined;
}

export function detect(format: Format, sheets: Sheet[]): Detection {
  const columns = [...new Set(sheets.flatMap((s) => s.columns))];
  const base = { approved: false, format, sectionSeparator: ' > ', values: {}, mask: columns.filter((c) => PERSONAL_COLUMNS.includes(c)) };

  if (format === 'xml') {
    return {
      preset: 'testrail-xml',
      confidence: 'high',
      mapping: {
        ...base,
        preset: 'testrail-xml',
        sourceKind: 'testrail',
        map: {
          id: 'id', title: 'title', section: '_section', priority: 'priority', type: 'type', preconditions: 'custom.preconds',
          steps: 'custom.steps_separated.step', stepsText: 'custom.steps', expectedText: 'custom.expected', refs: 'references',
        },
        stepFields: { action: 'content', expected: 'expected' },
        mask: columns.filter((c) => /created_by|updated_by|assigned/i.test(c)),
      },
    };
  }

  if (format === 'json') {
    const used = new Set<string>();
    const map: Mapping['map'] = {};
    for (const f of ['id', 'title', 'section', 'priority', 'type', 'preconditions', 'refs', 'tags'] as const) {
      const c = pick(columns, [f, ...GENERIC_SYNONYMS[f]], used);
      if (c) map[f] = c;
    }
    const stepsKey = columns.find((c) => c === 'steps') ?? 'steps';
    map.steps = stepsKey;
    return { preset: 'json', confidence: map.id && map.title ? 'high' : 'low', mapping: { ...base, preset: 'json', sourceKind: 'json', map, stepFields: { action: 'action', expected: 'expected' } } };
  }

  const isTestRail = columns.includes('ID') && columns.includes('Title') && (columns.includes('Section') || columns.includes('Section Hierarchy') || columns.includes('Steps (Step)'));
  const used = new Set<string>();
  const map: Mapping['map'] = {};
  if (isTestRail) {
    for (const [f, cands] of Object.entries(TESTRAIL_COLUMNS) as [Field, string[]][]) {
      const c = pick(columns, cands, used);
      if (c) map[f] = c;
    }
    const preset = format === 'xlsx' ? 'testrail-xlsx' : 'testrail-csv';
    return { preset, confidence: 'high', mapping: { ...base, preset, sourceKind: 'testrail', map } };
  }
  for (const f of FIELDS) {
    const c = pick(columns, GENERIC_SYNONYMS[f], used);
    if (c) map[f] = c;
  }
  const confidence = map.id && map.title && (map.steps || map.stepsText) ? 'medium' : 'low';
  return { preset: 'generic', confidence, mapping: { ...base, preset: 'generic', sourceKind: 'generic', map } };
}

export function mappingYaml(m: Mapping, unmapped: string[]): string {
  const header = [
    '# qeh import mapping: source column (or XML/JSON path) -> canonical field.',
    '# Review it, correct any field, then set "approved: true" to allow "qeh import --apply".',
    `# Unmapped columns are preserved under "extra" on every case: ${unmapped.length ? unmapped.join(', ') : '(none)'}`,
    '',
  ].join('\n');
  return header + YAML.stringify(m, { lineWidth: 0 });
}

export function parseMapping(text: string, file: string): Mapping {
  const parsed = MappingFile.safeParse(YAML.parse(text));
  if (!parsed.success) throw new Error(`${file}: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

export function mappedColumns(m: Mapping): Set<string> {
  const set = new Set<string>(Object.values(m.map).filter(Boolean) as string[]);
  return set;
}

export const cell = (row: Row, path: string | undefined): unknown => (path ? getPath(row, path) : undefined);
