import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type * as TS from 'typescript';
import YAML from 'yaml';
import { type Case, loadCases } from '../cases/schema.ts';
import { json, readJson, sha256, writeIfChanged } from '../core/fsutil.ts';
import { type Check, type PrimitiveResult, worst } from '../core/result.ts';
import { loadTypeScript } from '../kb/api-surface.ts';
import { bind, normalizeStepText, readStepLibrary, type StepDef } from '../render/steps.ts';
import { compileGate } from './gate.ts';
import { run } from './run.ts';

// Quality gates for generated tests (section 15). Each gate returns checks with the gate ID.

interface Finding {
  gate: string;
  file: string;
  line: number;
  message: string;
  severity: 'fail' | 'warn';
}

function walk(dir: string, match: (name: string) => boolean, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules' && !e.name.startsWith('.')) walk(p, match, out); }
    else if (match(e.name)) out.push(p);
  }
  return out.sort();
}

const posix = (root: string, p: string) => relative(root, p).replace(/\\/g, '/');

// A comment on the same line or the line above counts as a stated reason.
function hasReason(sf: TS.SourceFile, node: TS.Node): boolean {
  const lines = sf.text.split('\n');
  const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line;
  return /\/\/\s*\S/.test(lines[line] ?? '') || /^\s*\/\/\s*\S/.test(lines[line - 1] ?? '');
}

const BAD_SELECTOR = /:nth-(child|of-type)\(|>>\s*nth=|^\s*(xpath=)?\/\/.*\[\d+\]|^\s*xpath=.{60,}|^\s*\/\/[^'"]{60,}/;

function isTautology(ts: typeof TS, call: TS.CallExpression): boolean {
  // expect(<literal>).toBe(<literal>) and friends assert nothing about the application.
  let e: TS.Expression = call.expression;
  if (!ts.isPropertyAccessExpression(e)) return false;
  const matcherArgs = call.arguments;
  e = e.expression;
  while (ts.isPropertyAccessExpression(e)) e = e.expression;
  if (!ts.isCallExpression(e) || !ts.isIdentifier(e.expression) || e.expression.text !== 'expect') return false;
  const lit = (n?: TS.Node) => !!n && (ts.isLiteralExpression(n) || n.kind === ts.SyntaxKind.TrueKeyword || n.kind === ts.SyntaxKind.FalseKeyword || n.kind === ts.SyntaxKind.NullKeyword);
  return lit(e.arguments[0]) && (matcherArgs.length === 0 || matcherArgs.every(lit));
}

export function staticFindings(root: string, app: string): Finding[] {
  const ts = loadTypeScript(root);
  const appDir = join(root, 'apps', app);
  const testsDir = join(appDir, 'tests');
  const { defs } = readStepLibrary(root, join(testsDir, 'steps'));
  const byName = new Map<string, StepDef>();
  for (const d of defs) byName.set(d.name, d);
  const findings: Finding[] = [];
  const add = (gate: string, file: string, sf: TS.SourceFile | undefined, node: TS.Node | number, message: string, severity: 'fail' | 'warn' = 'fail') => {
    const line = typeof node === 'number' ? node : sf!.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
    findings.push({ gate, file, line, message, severity });
  };

  for (const file of walk(testsDir, (n) => n.endsWith('.ts') && !n.endsWith('.d.ts'))) {
    const rel = posix(root, file);
    const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    const isSpec = file.endsWith('.spec.ts');
    const visit = (n: TS.Node) => {
      if (ts.isCallExpression(n)) {
        const callee = n.expression.getText(sf);
        // ---- G3 forbidden patterns ----
        if (/\.waitForTimeout$/.test(callee)) add('G3', rel, sf, n, 'fixed sleep (waitForTimeout); wait with a web-first assertion instead');
        if (/^(test|it|describe|test\.describe)(\.\w+)*\.only$/.test(callee)) add('G3', rel, sf, n, `${callee} must not be committed`);
        if (/\.nth$/.test(callee) && !hasReason(sf, n)) add('G3', rel, sf, n, 'positional locator nth() without a stated reason');
        if (/\.(first|last)$/.test(callee) && /locator|getBy|filter/.test(callee) && !hasReason(sf, n)) add('G3', rel, sf, n, `${callee.split('.').pop()}() picks by position; prefer a unique locator`, 'warn');
        if (/(^|\.)(locator|\$|\$\$|waitForSelector)$/.test(callee)) {
          const a = n.arguments[0];
          if (a && (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a)) && BAD_SELECTOR.test(a.text)) add('G3', rel, sf, a, `brittle selector "${a.text}"; use role, label or test-id locators`);
        }
        if (/^test\.skip$/.test(callee)) {
          const reason = n.arguments.map((a) => a.getText(sf)).join(' ');
          if (!/[A-Z][A-Z0-9]+-\d+|https?:\/\//.test(reason)) add('G3', rel, sf, n, 'test.skip without a linked ticket');
        }
        if (isTautology(ts, n)) add('G2', rel, sf, n, 'tautological assertion compares constants');
        // ---- G2 assertions per test ----
        if (isSpec && /^test(\.only)?$/.test(callee)) {
          const body = n.arguments[n.arguments.length - 1];
          if (body && (ts.isArrowFunction(body) || ts.isFunctionExpression(body))) {
            let asserted = false;
            const scan = (x: TS.Node) => {
              if (asserted) return;
              if (ts.isCallExpression(x)) {
                let e: TS.Expression = x.expression;
                while (ts.isPropertyAccessExpression(e)) e = e.expression;
                if (ts.isIdentifier(e) && e.text === 'expect') { asserted = true; return; }
                // Rendered specs assert inside step definitions: stepName.fn(...)
                if (ts.isPropertyAccessExpression(x.expression) && x.expression.name.text === 'fn' && ts.isIdentifier(x.expression.expression)) {
                  if (byName.get(x.expression.expression.text)?.asserts) { asserted = true; return; }
                }
              }
              ts.forEachChild(x, scan);
            };
            scan(body);
            if (!asserted) add('G2', rel, sf, n, 'test has no assertion (directly or in the steps it calls)');
          }
        }
      }
      if (ts.isPropertyAssignment(n) && n.name.getText(sf) === 'force' && n.initializer.kind === ts.SyntaxKind.TrueKeyword && !hasReason(sf, n)) {
        add('G3', rel, sf, n, 'force: true without a stated reason');
      }
      if (ts.isCatchClause(n) && n.block.statements.length === 0) add('G3', rel, sf, n, 'empty catch block hides failures');
      if (ts.isAsExpression(n) && n.type.kind === ts.SyntaxKind.AnyKeyword) add('G3', rel, sf, n, '"as any" defeats the compile gate');
      ts.forEachChild(n, visit);
    };
    visit(sf);
    for (const [i, line] of sf.text.split('\n').entries()) {
      if (/@ts-(ignore|expect-error|nocheck)/.test(line)) add('G3', rel, undefined, i + 1, 'TypeScript suppression comment defeats the compile gate');
    }
  }

  // ---- G7 traceability, and G2 for Gherkin scenarios ----
  const { cases } = loadCases(join(appDir, 'cases'));
  const caseById = new Map<string, Case>(cases.map((c) => [c.case.id, c.case]));
  const rulesDir = join(appDir, 'model', 'rules');
  const approvedRules = new Set(
    walk(rulesDir, (n) => n.endsWith('.yaml')).map((f) => YAML.parse(readFileSync(f, 'utf8'))).filter((r) => r?.status === 'approved').map((r) => String(r.id)),
  );
  const testFiles = [...walk(join(testsDir), (n) => n.endsWith('.spec.ts')), ...walk(join(testsDir, 'features'), (n) => n.endsWith('.feature'))].filter(
    (f) => !f.endsWith('seed.spec.ts') && !f.startsWith(join(testsDir, 'steps')),
  );
  for (const file of testFiles) {
    const rel = posix(root, file);
    const text = readFileSync(file, 'utf8');
    const m = /qeh:generated case=(\S+) rules=(\S+)/.exec(text.slice(0, 400));
    if (!m) { add('G7', rel, undefined, 1, 'no traceability header (qeh:generated case=… rules=…)'); continue; }
    const c = caseById.get(m[1]!);
    if (!c) add('G7', rel, undefined, 1, `case ${m[1]} does not exist`);
    else if (c.status === 'removed') add('G7', rel, undefined, 1, `case ${m[1]} was removed from the source`);
    const characterization = /@characterization/.test(text);
    for (const r of m[2] === 'none' ? [] : m[2]!.split(',')) {
      if (!approvedRules.has(r) && !characterization) add('G7', rel, undefined, 1, `rule ${r} is not an approved business rule (tag the test @characterization or approve the rule)`);
    }
    if (file.endsWith('.feature') && !/^\s*@fixme/m.test(text)) {
      const steps = [...text.matchAll(/^\s*(Given|When|Then|And|But)\s+(.+)$/gm)].map((x) => bind(normalizeStepText(x[2]!), defs).binding?.def);
      if (!steps.some((d) => d?.asserts)) add('G2', rel, undefined, 1, 'scenario has no step that asserts');
    }
  }
  return findings;
}

export function staticGate(root: string, app: string): PrimitiveResult<{ findings: Finding[] }> {
  const findings = staticFindings(root, app);
  const checks: Check[] = findings.map((f) => ({ id: f.gate, status: f.severity, message: `${f.file}:${f.line} ${f.message}` }));
  for (const g of ['G2', 'G3', 'G7']) if (!findings.some((f) => f.gate === g && f.severity === 'fail')) checks.push({ id: g, status: 'ok', message: { G2: 'every test asserts', G3: 'no forbidden patterns', G7: 'every test traces to an existing case and approved rules' }[g]! });
  return { primitive: 'gate static', status: worst(checks.map((c) => c.status)), data: { findings }, checks };
}

// ---- G4 stability and G5 isolation (run-based, for new and changed tests) ----

const grepFor = (ids: string[]) => ids.map((id) => `@${id}(?![\\w-])`).join('|');

export async function stabilityGate(root: string, app: string, cases: string[], repeat = 5): Promise<PrimitiveResult> {
  const r = await run(root, { app, grep: grepFor(cases), repeatEach: repeat, extra: ['--retries=0'] });
  const s = r.data?.stats;
  const ok = r.status === 'ok' && !!s && s.failed === 0 && s.flaky === 0 && s.passed > 0;
  return {
    primitive: 'gate stability',
    status: ok ? 'ok' : 'fail',
    checks: [{ id: 'G4', status: ok ? 'ok' : 'fail', message: s ? `${repeat} repeats: ${s.passed} passed, ${s.failed} failed, ${s.flaky} flaky` : 'run produced no results' }],
    artifacts: r.artifacts,
  };
}

export async function isolationGate(root: string, app: string, cases: string[], seed = String(randomBytes(4).readUInt32BE(0))): Promise<PrimitiveResult> {
  const checks: Check[] = [];
  // Each case alone, in a seeded shuffled order: exposes order and shared-data dependencies.
  let x = Number(seed) % 2 ** 31 || 1;
  const order = [...cases].sort().map((c) => ({ c, k: (x = (x * 1103515245 + 12345) % 2 ** 31) })).sort((a, b) => a.k - b.k).map((o) => o.c);
  for (const id of order) {
    const r = await run(root, { app, grep: grepFor([id]), extra: ['--retries=0', '--workers=1'] });
    checks.push({ id: 'G5:alone', status: r.status === 'ok' ? 'ok' : 'fail', message: `${id} alone (shuffle seed ${seed})` });
  }
  const all = await run(root, { app, grep: grepFor(cases), extra: ['--retries=0', '--fully-parallel'] });
  checks.push({ id: 'G5:parallel', status: all.status === 'ok' ? 'ok' : 'fail', message: `${cases.length} case(s) together in parallel` });
  // Playwright's own shuffle (1.64+): files and parallel tests in a random order within one run, same seed.
  const shuffled = await run(root, { app, grep: grepFor(cases), shuffle: seed, extra: ['--retries=0', '--fully-parallel'] });
  checks.push({ id: 'G5:shuffled', status: shuffled.status === 'ok' ? 'ok' : 'fail', message: `${cases.length} case(s) together in a shuffled order (seed ${seed}; reproduce with qeh run --shuffle ${seed})` });
  return { primitive: 'gate isolation', status: worst(checks.map((c) => c.status)), data: { seed, order }, checks };
}

// ---- G8 review records ----

export interface Review {
  target: string;
  hash: string;
  verdict: 'accept' | 'reject';
  reviewer: string; // agent:qe-reviewer or human:<name>
  notes: string;
  at: string;
}

const reviewsFile = (root: string, app: string) => join(root, 'apps', app, 'model', 'reviews.json');

export function recordReview(root: string, app: string, target: string, verdict: Review['verdict'], reviewer: string, notes: string): PrimitiveResult<Review> {
  if (!/^(agent:[a-z0-9-]+|human:.+)$/.test(reviewer)) return { primitive: 'review', status: 'fail', errors: ['reviewer must be agent:<name> or human:<name>'] };
  // Separation of duties (FR-AGT-05): the agent that generates a test never approves it.
  if (reviewer === 'agent:qe-generator' || reviewer === 'agent:qe-healer') return { primitive: 'review', status: 'fail', errors: [`${reviewer} authors tests and cannot review them`] };
  const file = join(root, target);
  if (!existsSync(file)) return { primitive: 'review', status: 'fail', errors: [`${target} does not exist`] };
  const review: Review = { target: target.replace(/\\/g, '/'), hash: sha256(readFileSync(file, 'utf8')).slice(0, 16), verdict, reviewer, notes, at: new Date().toISOString() };
  const all = readJson<Review[]>(reviewsFile(root, app)) ?? [];
  writeIfChanged(reviewsFile(root, app), json([...all, review]));
  return { primitive: 'review', status: 'ok', data: review };
}

export function reviewGate(root: string, app: string): PrimitiveResult {
  const testsDir = join(root, 'apps', app, 'tests');
  const reviews = readJson<Review[]>(reviewsFile(root, app)) ?? [];
  const { cases } = loadCases(join(root, 'apps', app, 'cases'));
  const checks: Check[] = [];
  const targets = [...walk(join(testsDir, 'steps'), (n) => n.endsWith('.steps.ts')), ...walk(join(testsDir, 'pages'), (n) => n.endsWith('.ts')), ...walk(join(testsDir, 'fixtures'), (n) => n.endsWith('.ts'))];
  for (const file of targets) {
    const rel = posix(root, file);
    const hash = sha256(readFileSync(file, 'utf8')).slice(0, 16);
    const latest = reviews.filter((r) => r.target === rel && r.hash === hash).at(-1);
    checks.push(!latest
      ? { id: 'G8', status: 'fail', message: `${rel} has no review of its current content`, hint: 'Ask qe-reviewer to review it' }
      : latest.verdict === 'reject'
        ? { id: 'G8', status: 'fail', message: `${rel} was rejected by ${latest.reviewer}: ${latest.notes}` }
        : { id: 'G8', status: 'ok', message: `${rel} accepted by ${latest.reviewer}` });
  }
  // Critical flows also need a human approval of the step library they use.
  const critical = cases.filter((c) => c.case.priority === 'critical' && ['imported', 'approved'].includes(c.case.status)).map((c) => c.case.id);
  if (critical.length && targets.length) {
    const human = targets.every((f) => {
      const rel = posix(root, f);
      const hash = sha256(readFileSync(f, 'utf8')).slice(0, 16);
      return reviews.some((r) => r.target === rel && r.hash === hash && r.verdict === 'accept' && r.reviewer.startsWith('human:'));
    });
    checks.push({ id: 'G8:critical', status: human ? 'ok' : 'fail', message: human ? 'critical flows approved by a human' : `critical cases ${critical.join(', ')} need a human approval of the step library` });
  }
  if (!checks.length) checks.push({ id: 'G8', status: 'ok', message: 'nothing to review' });
  return { primitive: 'gate review', status: worst(checks.map((c) => c.status)), checks };
}

export async function allGates(root: string, app: string, cases?: string[]): Promise<PrimitiveResult> {
  const parts: PrimitiveResult[] = [await compileGate(root, { app }), staticGate(root, app), reviewGate(root, app)];
  if (cases?.length) parts.push(await stabilityGate(root, app, cases), await isolationGate(root, app, cases));
  const checks = parts.flatMap((p) => (p.checks ?? []).map((c) => ({ ...c, id: c.id.startsWith('G') ? c.id : `${p.primitive}:${c.id}` })));
  return { primitive: 'gate all', status: worst(parts.map((p) => p.status)), checks };
}
