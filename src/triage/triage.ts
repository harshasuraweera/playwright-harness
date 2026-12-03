import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { loadCases } from '../cases/schema.ts';
import { loadAppConfig } from '../config/load.ts';
import { json, readJson, sha256, writeIfChanged } from '../core/fsutil.ts';
import type { PrimitiveResult } from '../core/result.ts';

// Triage (FR-TRI-01..05): classify each failure with evidence and confidence, group failures that share a
// root cause, draft defect reports, and track flake rates. Deterministic; the triager agent refines low-confidence items.

export type Category = 'product-defect' | 'test-defect' | 'environment' | 'data' | 'flaky';

export interface Failure {
  test: string;
  project: string;
  file: string;
  caseId?: string;
  rules: string[];
  status: 'unexpected' | 'flaky';
  error: string;
  step?: string;
  attachments: { name: string; path: string }[];
}

export interface Classification { category: Category; confidence: 'high' | 'medium' | 'low'; reason: string }

export interface Group {
  id: string;
  signature: string;
  classification: Classification;
  failures: Failure[];
  defect?: DefectDraft;
}

export interface DefectDraft {
  title: string;
  severity: 'critical' | 'major' | 'minor';
  steps: string[];
  expected: string;
  actual: string;
  environment: string;
  links: string[];
  cases: string[];
  rules: string[];
}

const stripAnsi = (s: string) => s.replace(/\u001b\[[0-9;]*m/g, '');

const RULES: { category: Category; confidence: Classification['confidence']; re: RegExp; reason: string }[] = [
  { category: 'environment', confidence: 'high', re: /net::ERR_|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ECONNRESET|socket hang up|Browser closed|browserType\.launch|Executable doesn't exist|\b(502|503|504)\b.*(Bad Gateway|Service Unavailable|Gateway Timeout)?/i, reason: 'network, browser or gateway failure outside the application logic' },
  { category: 'environment', confidence: 'high', re: /no session for role|credentials for role .* are not set|still on the sign-in form/i, reason: 'test accounts or sessions are not available' },
  { category: 'test-defect', confidence: 'high', re: /strict mode violation|is not a function|ReferenceError|TypeError: Cannot read|SyntaxError|no step definition|Missing step|qeh: no value for path parameter|fixture ".*" not found/i, reason: 'the test code or step library is broken, not the product' },
  { category: 'data', confidence: 'medium', re: /\b409\b|already exists|duplicate key|unique constraint|out of stock|not enough (stock|balance)/i, reason: 'the run collided with existing or exhausted test data' },
  // Order matters: "element not found" messages also contain Expected/Received, so they come first.
  { category: 'test-defect', confidence: 'low', re: /element\(s\) not found|waiting for (locator|getBy)|Timeout \d+ms exceeded/i, reason: 'an element was not found: a changed locator (test) or a missing feature (product); check the snapshot' },
  { category: 'product-defect', confidence: 'high', re: /Internal Server Error|Expected value: 5\d\d\b|Received(?: value)?: 5\d\d\b|\bstatus\b[^\n]*\b5\d\d\b/i, reason: 'the application returned a server error' },
  { category: 'product-defect', confidence: 'medium', re: /Expected[\s\S]*Received|\.(toBe|toEqual|toHaveText|toContainText|toHaveValue|toHaveURL|toHaveTitle|toHaveCount|toContain|toMatchObject)\(.*\) failed/i, reason: 'the application produced a different value than the case expects' },
];

const ERROR_STATE = /something went wrong|an error (has )?occurred|internal server error|\b50[0-4]\b|service unavailable|exception|not available|page crashed|oops/i;

// The page at the moment of failure (Playwright's error-context snapshot) settles "element not found":
// an error state on the page is the product's fault; an intact page means the locator changed.
function pageAtFailure(f: Failure): string | undefined {
  const a = f.attachments.find((x) => x.name === 'error-context');
  try { return a && existsSync(a.path) ? readFileSync(a.path, 'utf8') : undefined; } catch { return undefined; }
}

export function classify(f: Failure): Classification {
  if (f.status === 'flaky') return { category: 'flaky', confidence: 'high', reason: 'passed on retry without a code change' };
  const text = stripAnsi(f.error);
  for (const r of RULES) {
    if (!r.re.test(text)) continue;
    if (r.category === 'test-defect' && r.confidence === 'low') {
      const page = pageAtFailure(f);
      if (page && ERROR_STATE.test(page)) return { category: 'product-defect', confidence: 'medium', reason: `the expected element is missing and the page shows an error state: "${ERROR_STATE.exec(page)![0]}"` };
      if (page) return { category: 'test-defect', confidence: 'medium', reason: 'the expected element is missing but the page renders normally: the locator or step probably changed' };
    }
    return { category: r.category, confidence: r.confidence, reason: r.reason };
  }
  return { category: 'test-defect', confidence: 'low', reason: 'no known signature; needs a person or the triager agent' };
}

// Root-cause signature: the error with volatile parts (numbers, quotes, ids, paths) removed, plus the step.
export function signature(f: Failure): string {
  const first = stripAnsi(f.error).split('\n').find((l) => l.trim()) ?? '';
  const norm = first
    .replace(/https?:\/\/[^\s'"]+/g, '<url>')
    .replace(/"[^"]*"|'[^']*'|`[^`]*`/g, '<str>')
    .replace(/\b[0-9a-f]{8,}\b/gi, '<id>')
    .replace(/\d+(\.\d+)?/g, '<n>')
    .replace(/\s+/g, ' ')
    .trim();
  return `${norm} @ ${(f.step ?? '').replace(/"[^"]*"/g, '<str>')}`;
}

interface JsonTest { projectName: string; status: string; annotations?: { type: string; description?: string }[]; results: { status: string; error?: { message?: string }; errors?: { message?: string }[]; steps?: { title: string; error?: unknown }[]; attachments?: { name: string; path?: string }[] }[] }
interface JsonSuite { specs?: { title: string; file: string; tags?: string[]; tests: JsonTest[] }[]; suites?: JsonSuite[] }

export function readFailures(reportFile: string): Failure[] {
  const report = readJson<{ suites: JsonSuite[] }>(reportFile);
  const out: Failure[] = [];
  const walk = (suites: JsonSuite[] = []) => {
    for (const s of suites) {
      for (const sp of s.specs ?? []) for (const t of sp.tests) {
        if (t.status !== 'unexpected' && t.status !== 'flaky') continue;
        const failed = t.results.find((r) => r.status !== 'passed' && r.status !== 'skipped') ?? t.results.at(-1)!;
        const tags = sp.tags ?? [];
        const caseId = t.annotations?.find((a) => a.type === 'case')?.description ?? tags.find((x) => /^@?TC-/.test(x))?.replace(/^@/, '');
        out.push({
          test: sp.title,
          project: t.projectName,
          file: sp.file,
          ...(caseId ? { caseId } : {}),
          rules: [...new Set([...(t.annotations ?? []).filter((a) => a.type === 'rule').map((a) => a.description ?? ''), ...tags.filter((x) => /^@?BR-/.test(x)).map((x) => x.replace(/^@/, ''))])].filter(Boolean),
          status: t.status as Failure['status'],
          error: failed.error?.message ?? failed.errors?.[0]?.message ?? '',
          ...(failed.steps?.find((st) => st.error) ? { step: failed.steps.find((st) => st.error)!.title } : {}),
          attachments: (failed.attachments ?? []).filter((a) => a.path).map((a) => ({ name: a.name, path: a.path! })),
        });
      }
      walk(s.suites);
    }
  };
  walk(report?.suites);
  return out;
}

function runDirs(envDir: string): string[] {
  return existsSync(envDir) ? readdirSync(envDir).filter((d) => /^\d{8}T\d{6}Z-/.test(d)).sort() : [];
}

export interface TriageOptions { app: string; env?: string; run?: string; flakeWindow?: number; flakeThreshold?: number }

export async function triage(root: string, opts: TriageOptions): Promise<PrimitiveResult> {
  const cfg = await loadAppConfig(root, opts.app, { env: opts.env });
  const appDir = join(root, 'apps', opts.app);
  const envDir = join(appDir, 'results', cfg.defaultEnvironment);
  const runs = runDirs(envDir).filter((d) => existsSync(join(envDir, d, 'functional', 'results.json')));
  const runId = opts.run ?? runs.at(-1);
  if (!runId) return { primitive: 'triage', status: 'fail', errors: ['no functional run with results; run "qeh run" first'] };
  const runDir = join(envDir, runId);
  const failures = readFailures(join(runDir, 'functional', 'results.json'));
  const manifest = readJson<Record<string, unknown>>(join(runDir, 'manifest.json')) ?? {};
  const cases = new Map(loadCases(join(appDir, 'cases')).cases.map((f) => [f.case.id, f.case]));

  // FR-TRI-02: group by root-cause signature and category.
  const groups = new Map<string, Group>();
  for (const f of failures) {
    const c = classify(f);
    const sig = `${c.category}|${signature(f)}`;
    const g = groups.get(sig) ?? { id: `G-${sha256(sig).slice(0, 8)}`, signature: signature(f), classification: c, failures: [] };
    g.failures.push(f);
    groups.set(sig, g);
  }
  // FR-TRI-03: defect drafts for suspected product defects.
  for (const g of groups.values()) {
    if (g.classification.category !== 'product-defect') continue;
    const first = g.failures[0]!;
    const c = first.caseId ? cases.get(first.caseId) : undefined;
    const priority = c?.priority ?? 'medium';
    g.defect = {
      title: `${c ? `${c.id}: ` : ''}${first.step ?? first.test} fails: ${stripAnsi(first.error).split('\n')[0]!.slice(0, 120)}`,
      severity: priority === 'critical' || priority === 'high' ? 'critical' : priority === 'medium' ? 'major' : 'minor',
      steps: c ? [...c.preconditions.map((p) => `Given ${p}`), ...c.steps.flatMap((s) => [s.action, ...(s.expected ? [`Expect: ${s.expected}`] : [])])] : [first.test],
      expected: c?.steps.find((s) => s.expected && first.step?.includes(s.expected))?.expected ?? c?.steps.filter((s) => s.expected).map((s) => s.expected!).join('; ') ?? 'see the test',
      actual: `${stripAnsi(first.error).split('\n').filter((l) => l.trim()).slice(0, 6).join('\n')}\n\nTriage: ${g.classification.reason}`,
      environment: `${manifest.env ?? cfg.defaultEnvironment} (${manifest.baseUrl ?? ''}), git ${String(manifest.gitSha ?? 'unknown').slice(0, 12)}, Playwright ${manifest.playwright ?? '?'}, browsers ${[...new Set(g.failures.map((f) => f.project))].join(', ')}`,
      links: g.failures.flatMap((f) => f.attachments.filter((a) => /trace|video|screenshot|error-context|har/i.test(a.name)).map((a) => relative(root, a.path).replace(/\\/g, '/'))).slice(0, 10),
      cases: [...new Set(g.failures.map((f) => f.caseId).filter(Boolean) as string[])],
      rules: [...new Set(g.failures.flatMap((f) => f.rules))],
    };
  }

  // FR-TRI-05: flake rate per test over the last N runs; propose quarantine above the threshold.
  const window = opts.flakeWindow ?? 20;
  const threshold = opts.flakeThreshold ?? 0.1;
  const recent = runs.slice(-window);
  const flakes = new Map<string, { flaky: number; seen: number }>();
  for (const r of recent) {
    const report = readJson<{ suites: JsonSuite[] }>(join(envDir, r, 'functional', 'results.json'));
    const walk = (suites: JsonSuite[] = []) => { for (const s of suites) { for (const sp of s.specs ?? []) for (const t of sp.tests) { const k = `${t.projectName} ${sp.title}`; const e = flakes.get(k) ?? { flaky: 0, seen: 0 }; e.seen++; if (t.status === 'flaky') e.flaky++; flakes.set(k, e); } walk(s.suites); } };
    walk(report?.suites);
  }
  const quarantine = [...flakes].filter(([, e]) => e.seen >= 3 && e.flaky / e.seen >= threshold).map(([test, e]) => ({ test, rate: Math.round((e.flaky / e.seen) * 100) / 100, runs: e.seen }));
  const totalTests = [...flakes.values()].reduce((n, e) => n + e.seen, 0);
  const totalFlaky = [...flakes.values()].reduce((n, e) => n + e.flaky, 0);
  const flakeRate = totalTests ? totalFlaky / totalTests : 0;

  const list = [...groups.values()].sort((a, b) => b.failures.length - a.failures.length || a.id.localeCompare(b.id));
  const data = { runId, failures: failures.length, groups: list.map((g) => ({ id: g.id, category: g.classification.category, confidence: g.classification.confidence, reason: g.classification.reason, signature: g.signature, tests: g.failures.map((f) => `${f.project}: ${f.test}`), ...(g.defect ? { defect: g.defect } : {}) })), flake: { window: recent.length, rate: Math.round(flakeRate * 1000) / 1000, budget: 0.02, quarantine } };
  writeIfChanged(join(runDir, 'triage.json'), json(data));
  const md = [
    `# Triage: ${opts.app} / ${runId}`, '',
    `${failures.length} failure(s) in ${list.length} group(s). Flake rate over the last ${recent.length} run(s): ${(flakeRate * 100).toFixed(1)}% (budget 2%).`, '',
    '| Group | Category | Confidence | Tests | Signature |', '| --- | --- | --- | --- | --- |',
    ...list.map((g) => `| ${g.id} | ${g.classification.category} | ${g.classification.confidence} | ${g.failures.length} | ${g.signature.replace(/\|/g, '\\|').slice(0, 140)} |`), '',
    ...list.flatMap((g) => [
      `## ${g.id}: ${g.classification.category} (${g.classification.confidence})`, '', g.classification.reason, '',
      ...g.failures.map((f) => `- ${f.project}: ${f.test}${f.caseId ? ` [${f.caseId}]` : ''}`), '',
      ...(g.defect ? ['### Draft defect report', '', `**${g.defect.title}**`, '', `Severity: ${g.defect.severity}. Environment: ${g.defect.environment}.`, '', 'Steps:', ...g.defect.steps.map((s, i) => `${i + 1}. ${s}`), '', `Expected: ${g.defect.expected}`, '', 'Actual:', '```', g.defect.actual, '```', '', `Cases: ${g.defect.cases.join(', ') || '-'}. Rules: ${g.defect.rules.join(', ') || '-'}.`, '', 'Evidence:', ...g.defect.links.map((l) => `- ${l}`), '', `File it after review: \`npx qeh triage-file --app ${opts.app} --run ${runId} --group ${g.id} --to github|jira\``, ''] : []),
    ]),
    ...(quarantine.length ? ['## Quarantine proposals', '', 'Needs a person to assign an owner and an expiry date; quarantined tests still run and report.', '', ...quarantine.map((q) => `- ${q.test}: flaky in ${(q.rate * 100).toFixed(0)}% of ${q.runs} runs`), ''] : []),
  ].join('\n');
  writeIfChanged(join(runDir, 'triage.md'), md);
  const product = list.filter((g) => g.classification.category === 'product-defect').length;
  return {
    primitive: 'triage',
    status: failures.length ? 'warn' : 'ok',
    data,
    checks: [
      { id: 'groups', status: failures.length ? 'warn' : 'ok', message: `${failures.length} failure(s) in ${list.length} group(s): ${(['product-defect', 'test-defect', 'environment', 'data', 'flaky'] as Category[]).map((c) => `${list.filter((g) => g.classification.category === c).length} ${c}`).join(', ')}` },
      { id: 'defects', status: product ? 'warn' : 'ok', message: `${product} draft defect report(s) waiting for review` },
      { id: 'flake', status: flakeRate > 0.02 ? 'warn' : 'ok', message: `flake rate ${(flakeRate * 100).toFixed(1)}% over ${recent.length} run(s); ${quarantine.length} quarantine proposal(s)` },
    ],
    artifacts: [relative(root, join(runDir, 'triage.md'))],
  };
}
