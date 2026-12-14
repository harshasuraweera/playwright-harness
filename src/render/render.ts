import { createRequire } from 'node:module';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, posix, relative } from 'node:path';
import { type Case, loadCases } from '../cases/schema.ts';
import { loadAppConfig } from '../config/load.ts';
import { json, readJson, sha256, writeIfChanged } from '../core/fsutil.ts';
import type { PrimitiveResult } from '../core/result.ts';
import type { ApiCaseData } from '../api/generate.ts';
import { loadRules } from '../discover/discover.ts';
import { bind, normalizeStepText, readStepLibrary, type StepDef } from './steps.ts';
import { loadTemplate, renderTemplate } from './template.ts';

// Renders canonical cases into Playwright specs and/or Gherkin features (FR-TD-02, FR-TD-03).
// Output depends only on cases, step library, templates and config, so it is byte-identical on re-render.

const HASH_TOKEN = '__QEH_HASH__';
const MANIFEST = '.qeh-rendered.json';
export const RENDER_STATUSES: Case['status'][] = ['imported', 'approved'];

type Kind = 'given' | 'when' | 'then';
const KEYWORD: Record<Kind, string> = { given: 'Given', when: 'When', then: 'Then' };

interface PlannedStep {
  kind: Kind;
  text: string;
  def?: StepDef;
  args: unknown[];
  ambiguous?: string[];
}

export interface RenderOptions {
  app: string;
  style?: 'playwright' | 'gherkin' | 'both';
  suite?: string;
  check?: boolean; // report what would change without writing
}

export interface RenderData {
  style: string;
  cases: number;
  rendered: number;
  written: string[];
  unchanged: number;
  removed: string[];
  proposals: string[];
  fixme: number;
  unbound: { text: string; cases: string[] }[];
  ambiguous: { text: string; definitions: string[] }[];
  libraryErrors: string[];
}

const posixRel = (from: string, to: string) => {
  const r = relative(from, to).replace(/\\/g, '/');
  return r.startsWith('.') ? r : `./${r}`;
};

export function withHash(text: string): string {
  return text.replace(HASH_TOKEN, sha256(text).slice(0, 16));
}

// Re-stamps a generated file after a deliberate harness-side edit (for example an import rename in "qeh upgrade").
export function rehash(text: string): string {
  const m = /hash=([0-9a-f]{16})/.exec(text.slice(0, 400));
  return m ? withHash(text.replace(`hash=${m[1]}`, `hash=${HASH_TOKEN}`)) : text;
}

// A generated file is untouched when its body still hashes to the value in its header.
export function isPristine(raw: string): boolean {
  // Git on Windows may check files out with CRLF; the hash is over LF content.
  const text = raw.replace(/\r\n/g, '\n');
  // The marker counts only as a tag: '@manual-edit' in a Playwright tag list or a Gherkin tag line.
  if (/['"`]@manual-edit['"`]|^\s*(@\S+\s+)*@manual-edit(\s|$)/m.test(text)) return false;
  const m = /hash=([0-9a-f]{16})/.exec(text.slice(0, 400));
  return !!m && sha256(text.replace(`hash=${m[1]}`, `hash=${HASH_TOKEN}`)).slice(0, 16) === m[1];
}

function planSteps(c: Case, defs: StepDef[]): PlannedStep[] {
  const raw: { kind: Kind; text: string }[] = [
    ...c.preconditions.map((p) => ({ kind: 'given' as const, text: p })),
    ...c.steps.flatMap((s) => [{ kind: 'when' as const, text: s.action }, ...(s.expected ? [{ kind: 'then' as const, text: s.expected }] : [])]),
  ];
  return raw.map(({ kind, text }) => {
    const t = normalizeStepText(text);
    const { binding, ambiguous } = bind(t, defs);
    return { kind, text: t, def: binding?.def, args: binding?.args ?? [], ambiguous: ambiguous?.map((d) => `${d.file}:${d.line}`) };
  });
}

let ruleStatus = new Map<string, string>();

// Tests built on rules nobody has approved yet are characterisation tests, not requirements (FR-DIS-09).
function tags(c: Case): string[] {
  const unapproved = c.rules.some((r) => ruleStatus.get(r) !== 'approved');
  return [`@${c.id}`, `@priority-${c.priority}`, ...c.rules.map((r) => `@${r}`), ...c.tags.map((t) => `@${t}`), ...(unapproved ? ['@characterization'] : [])];
}

// Named test locks (Playwright 1.63+) keep tests that share a resource from running at the same time (FR-EXE-02).
function lockOption(c: Case): string {
  const lock = (c.data as { lock?: unknown } | undefined)?.lock;
  return typeof lock === 'string' && lock ? `, lock: ${JSON.stringify(lock)}` : '';
}

function annotations(c: Case): { type: string; description: string }[] {
  return [
    { type: 'case', description: c.id },
    ...c.rules.map((r) => ({ type: 'rule', description: r })),
    { type: 'source', description: `${c.source.kind}:${c.source.ref}` },
  ];
}

// Apps can provide their own fixtures: tests/fixtures/index.ts exporting `test` (for example test.extend(dataFixtures)).
function fixturesFile(root: string, outFile: string): string | undefined {
  let dir = dirname(outFile);
  while (dir.length > root.length) { const f = join(dir, 'fixtures', 'index.ts'); if (existsSync(f) && dir.endsWith('tests')) return f; dir = dirname(dir); }
  return undefined;
}

function renderSpec(root: string, tpl: string, c: Case, casePathRel: string, outFile: string, steps: PlannedStep[]): string {
  const fx = fixturesFile(root, outFile);
  const fixme = steps.some((s) => !s.def);
  const byFile = new Map<string, Set<string>>();
  for (const s of steps) if (s.def) (byFile.get(s.def.file) ?? byFile.set(s.def.file, new Set()).get(s.def.file)!).add(s.def.name);
  const imports = fixme ? [] : [...byFile].sort(([a], [b]) => a.localeCompare(b)).map(([file, names]) => ({ from: posixRel(dirname(outFile), join(root, file)), names: [...names].sort().join(', ') }));
  const fixtures = [...new Set(steps.flatMap((s) => s.def?.fixtures ?? []))].sort();
  const view = {
    id: c.id,
    rules: c.rules.join(',') || 'none',
    source: `${c.source.kind}:${c.source.ref}`,
    hash: HASH_TOKEN,
    casePath: casePathRel,
    testImport: fx ? posixRel(dirname(outFile), fx) : '@playwright/test',
    imports,
    describe: JSON.stringify(c.section.join(' > ') || 'cases'),
    title: JSON.stringify(`${c.id} ${c.title}`),
    tags: JSON.stringify(tags(c)),
    annotations: JSON.stringify(annotations(c)),
    lockOption: lockOption(c),
    fixme,
    fixtures: fixtures.length ? `{ ${fixtures.join(', ')} }` : '{}',
    steps: steps.map((s) => ({
      label: `${KEYWORD[s.kind]} ${s.text}`,
      labelJson: JSON.stringify(`${KEYWORD[s.kind]} ${s.text}`),
      unbound: !s.def,
      call: s.def ? `${s.def.name}.fn(${s.def.fixtures.length ? `{ ${s.def.fixtures.join(', ')} }` : '{}'}${s.args.map((a) => `, ${JSON.stringify(a)}`).join('')})` : '',
    })),
  };
  return withHash(renderTemplate(tpl, view));
}

// Gherkin keywords in the configured language, from Cucumber's own dialect table (the one playwright-bdd parses).
type Dialect = Record<'feature' | 'scenario' | 'given' | 'when' | 'then' | 'and', string[]>;
const dialects = createRequire(import.meta.url)('@cucumber/gherkin/dist/src/gherkin-languages.json') as Record<string, Dialect>;

export function gherkinKeywords(language: string) {
  const d = dialects[language];
  if (!d) throw new Error(`unknown Gherkin language "${language}"; use a code such as en, de, fr, es, nl`);
  const pick = (list: string[]) => list.find((k) => k.trim() !== '*')!.trim();
  // "Scenario" reads better than "Example" where a dialect offers both.
  const scenario = d.scenario.find((k) => /cen|szen/i.test(k)) ?? d.scenario[0]!;
  return { feature: d.feature[0]!, scenario, given: pick(d.given), when: pick(d.when), then: pick(d.then), and: pick(d.and) };
}

let gherkinLanguage = 'en';

function renderFeature(tpl: string, c: Case, casePathRel: string, steps: PlannedStep[]): string {
  let prev: Kind | undefined;
  const kw = gherkinKeywords(gherkinLanguage);
  const localized: Record<Kind, string> = { given: kw.given, when: kw.when, then: kw.then };
  const view = {
    language: gherkinLanguage === 'en' ? '' : gherkinLanguage,
    featureKw: kw.feature,
    scenarioKw: kw.scenario,
    id: c.id,
    rules: c.rules.join(',') || 'none',
    source: `${c.source.kind}:${c.source.ref}`,
    hash: HASH_TOKEN,
    casePath: casePathRel,
    featureTags: tags(c).join(' '),
    feature: c.section.join(' > ') || 'Cases',
    scenarioTags: steps.some((s) => !s.def) ? '@fixme' : `@${c.source.kind}`,
    scenario: `${c.id} ${c.title}`,
    steps: steps.map((s) => {
      const keyword = s.kind === prev ? kw.and : localized[s.kind];
      prev = s.kind;
      return { keyword, text: s.text };
    }),
  };
  return withHash(renderTemplate(tpl, view));
}

function renderApi(tpl: string, c: Case, casePathRel: string): string {
  const api = (c.data as unknown as ApiCaseData).api;
  const steps = api.steps.map((st, i) => {
    const { schema, expectStatus, ...request } = st;
    const who = st.auth ? 'invalid credentials' : st.role ?? 'anonymous';
    const setup = i < api.steps.length - 1;
    const label = `${setup ? 'Setup: ' : ''}${st.method} ${st.path} as ${who}`;
    return {
      label: JSON.stringify(label),
      request: JSON.stringify(request),
      anyClientError: expectStatus.length > 5,
      statuses: JSON.stringify(expectStatus),
      message: JSON.stringify(`status of ${st.method} ${st.path}`),
      schema: schema ? JSON.stringify(schema) : '',
    };
  });
  return withHash(renderTemplate(tpl, {
    id: c.id, rules: c.rules.join(',') || 'none', source: `${c.source.kind}:${c.source.ref}`, hash: HASH_TOKEN, casePath: casePathRel,
    describe: JSON.stringify(c.section.join(' > ')), title: JSON.stringify(`${c.id} ${c.title}`), tags: JSON.stringify(tags(c)), annotations: JSON.stringify(annotations(c)), lockOption: lockOption(c),
    server: JSON.stringify(api.server), security: api.security ? JSON.stringify(api.security) : 'undefined',
    steps, cleanup: JSON.stringify(api.cleanup.map(({ schema: _s, ...r }) => r)),
  }));
}

function listGenerated(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) listGenerated(p, out);
    else if (e.name.endsWith('.spec.ts') || e.name.endsWith('.feature')) {
      // A non-English feature starts with its "# language:" line, so the marker may be on line 2.
      const head = readFileSync(p, 'utf8').split('\n', 2).join('\n');
      if (e.name.endsWith('.feature') ? /^(# language: \S+\n)?# qeh:generated/.test(head) : head.startsWith('// qeh:generated')) out.push(p);
    }
  }
  return out;
}

export async function render(root: string, opts: RenderOptions): Promise<PrimitiveResult<RenderData>> {
  const cfg = await loadAppConfig(root, opts.app);
  const style = opts.style ?? cfg.style;
  const appDir = join(root, 'apps', opts.app);
  const testsDir = join(appDir, 'tests');
  const { cases, errors: caseErrors } = loadCases(join(appDir, 'cases'), opts.suite);
  if (caseErrors.length) return { primitive: 'render', status: 'fail', errors: caseErrors };
  const { defs, errors: libraryErrors } = readStepLibrary(root, join(testsDir, 'steps'));
  ruleStatus = new Map(loadRules(root, opts.app).map((r) => [r.id, r.status]));
  gherkinLanguage = cfg.gherkin.language;

  const specTpl = loadTemplate(root, 'playwright', 'spec.ts.tpl').source;
  const featureTpl = loadTemplate(root, 'gherkin', 'feature.tpl').source;
  const outputs = new Map<string, string>(); // absolute path -> content
  const unbound = new Map<string, Set<string>>();
  const ambiguous = new Map<string, string[]>();
  const trace: { case: string; status: string; rules: string[]; files: string[]; implemented: boolean }[] = [];
  let fixme = 0;
  const eligible = cases.filter((f) => RENDER_STATUSES.includes(f.case.status) && f.case.scope === 'functional');

  if (!eligible.length && cases.length) {
    return { primitive: 'render', status: 'warn', data: { rendered: 0 }, warnings: [`none of the ${cases.length} case(s) is approved or imported; review them (qeh cases list) and set status: approved before rendering`] } as PrimitiveResult<RenderData>;
  }
  for (const { path: cp, case: c } of eligible) {
    const steps = planSteps(c, defs);
    for (const s of steps) {
      if (s.ambiguous) ambiguous.set(s.text, s.ambiguous);
      else if (!s.def) (unbound.get(s.text) ?? unbound.set(s.text, new Set()).get(s.text)!).add(c.id);
    }
    if (steps.some((s) => !s.def)) fixme++;
    const caseRel = `apps/${opts.app}/cases/${cp}`;
    const files: string[] = [];
    if (style === 'playwright' || style === 'both') {
      const out = join(testsDir, 'e2e', cp.replace(/\.case\.yaml$/, '.spec.ts'));
      outputs.set(out, renderSpec(root, specTpl, c, caseRel, out, steps));
      files.push(out);
    }
    if (style === 'gherkin' || style === 'both') {
      const out = join(testsDir, 'features', cp.replace(/\.case\.yaml$/, '.feature'));
      outputs.set(out, renderFeature(featureTpl, c, caseRel, steps));
      files.push(out);
    }
    trace.push({ case: c.id, status: c.status, rules: c.rules, files: files.map((f) => relative(root, f).replace(/\\/g, '/')), implemented: !steps.some((s) => !s.def) });
  }

  // API cases render as Playwright API tests whatever the UI style (FR-API-02..05).
  const apiTpl = loadTemplate(root, 'api', 'spec.ts.tpl').source;
  const apiCases = cases.filter((f) => RENDER_STATUSES.includes(f.case.status) && f.case.scope === 'api');
  for (const { path: cp, case: c } of apiCases) {
    const out = join(testsDir, 'api', cp.replace(/^api\//, '').replace(/\.case\.yaml$/, '.spec.ts'));
    outputs.set(out, renderApi(apiTpl, c, `apps/${opts.app}/cases/${cp}`));
    trace.push({ case: c.id, status: c.status, rules: c.rules, files: [relative(root, out).replace(/\\/g, '/')], implemented: true });
  }

  if (style !== 'playwright') {
    const tpl = loadTemplate(root, 'gherkin', 'bdd-steps.ts.tpl').source;
    const adapter = join(testsDir, 'steps', 'bdd.generated.ts');
    const modules = [...new Set(defs.map((d) => d.file))].sort().map((f, i) => ({ alias: `steps${i}`, from: posixRel(dirname(adapter), join(root, f)) }));
    const fx = join(testsDir, 'fixtures', 'index.ts');
    outputs.set(adapter, withHash(renderTemplate(tpl, { hash: HASH_TOKEN, modules, aliases: modules.map((m) => m.alias).join(', '), fixturesImport: existsSync(fx) ? posixRel(dirname(adapter), fx) : '' })));
  }

  // Write, protecting hand-edited files: they get a proposal instead of being overwritten (FR-ORG-03).
  const manifestFile = join(testsDir, MANIFEST);
  const previous = new Set(readJson<string[]>(manifestFile) ?? []);
  const written: string[] = [];
  const proposals: string[] = [];
  let unchanged = 0;
  const rel = (p: string) => relative(root, p).replace(/\\/g, '/');
  for (const [file, content] of [...outputs].sort(([a], [b]) => a.localeCompare(b))) {
    const current = existsSync(file) ? readFileSync(file, 'utf8') : undefined;
    if (current === content) { unchanged++; continue; }
    if (current !== undefined && !isPristine(current)) {
      const proposal = join(appDir, '.qeh', 'proposals', relative(appDir, file));
      if (!opts.check) writeIfChanged(proposal, content);
      proposals.push(rel(file));
      continue;
    }
    if (!opts.check) writeIfChanged(file, content);
    written.push(rel(file));
  }
  // Remove generated files no longer produced (style switched, case removed), unless edited by hand.
  const removed: string[] = [];
  const candidates = new Set([...[...previous].map((p) => join(root, p)), ...listGenerated(join(testsDir, 'e2e')), ...listGenerated(join(testsDir, 'features')), ...listGenerated(join(testsDir, 'api'))]);
  for (const file of candidates) {
    if (outputs.has(file) || !existsSync(file)) continue;
    if (!isPristine(readFileSync(file, 'utf8'))) { proposals.push(`${rel(file)} (kept: edited by hand, no longer generated)`); continue; }
    if (!opts.check) rmSync(file);
    removed.push(rel(file));
  }

  const unboundList = [...unbound].map(([text, ids]) => ({ text, cases: [...ids].sort() })).sort((a, b) => b.cases.length - a.cases.length || a.text.localeCompare(b.text));
  if (!opts.check) {
    writeIfChanged(manifestFile, json([...outputs.keys()].map(rel).sort()));
    // Traceability matrix (FR-TD-10): rule -> case -> test file.
    writeIfChanged(join(appDir, 'model', 'traceability.json'), json(trace));
    writeIfChanged(join(appDir, 'model', 'traceability.md'), [
      '# Traceability', '', '| Case | Status | Rules | Implemented | Test files |', '| --- | --- | --- | --- | --- |',
      ...trace.map((t) => `| ${t.case} | ${t.status} | ${t.rules.join(', ') || '-'} | ${t.implemented ? 'yes' : 'no'} | ${t.files.map((f) => `\`${f.replace(`apps/${opts.app}/`, '')}\``).join('<br>')} |`), '',
    ].join('\n'));
    writeIfChanged(join(appDir, 'model', 'unbound-steps.md'), [
      '# Steps without a definition', '', 'Add a `defineStep` for each in `tests/steps/*.steps.ts` (reuse or parameterise existing ones first). Cases using them render as fixme.', '',
      ...unboundList.map((u) => `- ${u.text}  (${u.cases.length}: ${u.cases.slice(0, 8).join(', ')}${u.cases.length > 8 ? ', …' : ''})`), '',
    ].join('\n'));
  }

  const data: RenderData = {
    style,
    cases: cases.length,
    rendered: eligible.length,
    written,
    unchanged,
    removed,
    proposals,
    fixme,
    unbound: unboundList,
    ambiguous: [...ambiguous].map(([text, definitions]) => ({ text, definitions })),
    libraryErrors,
  };
  const warnings = [
    ...libraryErrors,
    ...data.ambiguous.map((a) => `ambiguous step "${a.text}" matches ${a.definitions.join(', ')}`),
    ...(fixme ? [`${fixme} case(s) rendered as fixme: ${unboundList.length} step text(s) have no definition (see model/unbound-steps.md)`] : []),
    ...(proposals.length ? [`${proposals.length} hand-edited file(s) not overwritten; proposals in apps/${opts.app}/.qeh/proposals/`] : []),
  ];
  return { primitive: opts.check ? 'render (check)' : 'render', status: libraryErrors.length || data.ambiguous.length ? 'fail' : warnings.length ? 'warn' : 'ok', data, warnings };
}
