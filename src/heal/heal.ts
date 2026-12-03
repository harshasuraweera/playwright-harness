import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type * as TS from 'typescript';
import YAML from 'yaml';
import { loadCases } from '../cases/schema.ts';
import { loadAppConfig } from '../config/load.ts';
import { json, readJson, writeIfChanged } from '../core/fsutil.ts';
import { type Check, type PrimitiveResult, worst } from '../core/result.ts';
import { loadTypeScript } from '../kb/api-surface.ts';
import { approvalNeed, blocked } from '../core/needs.ts';
import { classify, readFailures } from '../triage/triage.ts';

// Healing primitives (FR-HEAL-01..05). The healer agent proposes the patch; these primitives give it the
// evidence, enforce the allowed and forbidden changes mechanically, cap attempts, and deliver a pull request.

const MAX_ATTEMPTS = 3;
const git = (root: string, ...args: string[]) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
const healDir = (root: string, app: string, caseId: string) => join(root, 'apps', app, '.qeh', 'heal', caseId);

// ---- Evidence bundle (FR-HEAL-01) ----

export async function healBundle(root: string, app: string, runId: string | undefined, caseId: string, env?: string): Promise<PrimitiveResult> {
  const cfg = await loadAppConfig(root, app, { env });
  const appDir = join(root, 'apps', app);
  const envDir = join(appDir, 'results', cfg.defaultEnvironment);
  const runs = existsSync(envDir) ? readdirSync(envDir).filter((d) => existsSync(join(envDir, d, 'functional', 'results.json'))).sort() : [];
  const chosen = runId ?? runs.at(-1);
  if (!chosen) return { primitive: 'heal bundle', status: 'fail', errors: ['no functional run with results'] };
  const failures = readFailures(join(envDir, chosen, 'functional', 'results.json')).filter((f) => f.caseId === caseId);
  if (!failures.length) return { primitive: 'heal bundle', status: 'fail', errors: [`${caseId} did not fail in run ${chosen}`] };
  const f = failures[0]!;
  const verdict = classify(f);
  const c = loadCases(join(appDir, 'cases')).cases.find((x) => x.case.id === caseId);
  const testFile = join(appDir, f.file.replace(/^(\.\.\/)*/, ''));
  const specPath = existsSync(join(appDir, 'tests', f.file)) ? join(appDir, 'tests', f.file) : testFile;
  const spec = existsSync(specPath) ? readFileSync(specPath, 'utf8') : '';
  const stepFiles = [...spec.matchAll(/from '(\.[^']+\.steps\.ts)'/g)].map((m) => join(specPath, '..', m[1]!));
  const context = f.attachments.find((a) => a.name === 'error-context');
  const attempts = readJson<{ attempts: number }>(join(healDir(root, app, caseId), 'attempts.json'))?.attempts ?? 0;
  const md = [
    `# Heal bundle: ${caseId} (run ${chosen})`, '',
    `Triage: **${verdict.category}** (${verdict.confidence}): ${verdict.reason}.`,
    verdict.category === 'product-defect' ? '\n**Do not heal.** The evidence points to the product: report it as product-defect-suspected.\n' : '',
    `Attempts so far: ${attempts} of ${MAX_ATTEMPTS}.`, '',
    `## Failure (${f.project})`, '', f.step ? `Failing step: ${f.step}` : '', '', '```', f.error.replace(/\u001b\[[0-9;]*m/g, '').split('\n').slice(0, 25).join('\n'), '```', '',
    '## Page at failure (accessibility snapshot)', '', context && existsSync(context.path) ? readFileSync(context.path, 'utf8').slice(0, 6000) : '_not captured_', '',
    `## Case ${caseId}`, '', '```yaml', c ? YAML.stringify({ title: c.case.title, preconditions: c.case.preconditions, steps: c.case.steps }) : 'not found', '```', '',
    `## Step definitions in use`, '', ...stepFiles.filter(existsSync).map((s) => `- ${relative(root, s).replace(/\\/g, '/')}`), '',
    '## Evidence files', '', ...f.attachments.map((a) => `- ${a.name}: ${relative(root, a.path).replace(/\\/g, '/')}`), '',
    '## Rules', '', 'Allowed: locators, waits as web-first assertions, test data, setup order, page objects, step internals that keep the step meaning.',
    'Forbidden: removing or weakening assertions, changing expected values, try/catch around assertions, more retries or timeouts, skip/fixme without a ticket, editing rendered spec, feature or API test files.',
    `Check a patch with \`npx qeh heal check --app ${app}\` before \`npx qeh heal pr --app ${app} --case ${caseId} --reason "..."\`.`, '',
  ].join('\n');
  const out = join(healDir(root, app, caseId), 'bundle.md');
  writeIfChanged(out, md);
  return { primitive: 'heal bundle', status: verdict.category === 'product-defect' ? 'warn' : 'ok', data: { case: caseId, run: chosen, triage: verdict, attempts }, artifacts: [relative(root, out)] };
}

// ---- Patch check (FR-HEAL-02, 03) ----

interface Assertions { keys: string[]; inTry: number; timeouts: number[]; skips: string[] }

function assertions(ts: typeof TS, text: string): Assertions {
  const sf = ts.createSourceFile('x.ts', text, ts.ScriptTarget.Latest, true);
  const out: Assertions = { keys: [], inTry: 0, timeouts: [], skips: [] };
  const visit = (n: TS.Node, inTry: boolean) => {
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
      // expect(subject)[.not][.soft].matcher(args): the subject (locator) may change, matcher and args may not.
      let e: TS.Expression = n.expression;
      const chain: string[] = [n.expression.name.text];
      while (ts.isPropertyAccessExpression(e)) { e = e.expression; if (ts.isPropertyAccessExpression(e)) chain.unshift(e.name.text); }
      const head = ts.isCallExpression(e) ? e.expression.getText(sf) : '';
      if (/^expect(\.(soft|poll))?$/.test(head)) {
        out.keys.push(`${head}.${chain.join('.')}(${n.arguments.map((a) => a.getText(sf)).join(', ')})`);
        if (inTry) out.inTry++;
      }
      if (/^test\.(skip|fixme)$/.test(n.expression.getText(sf))) out.skips.push(n.getText(sf).slice(0, 120));
    }
    if (ts.isPropertyAssignment(n) && n.name.getText(sf) === 'timeout' && ts.isNumericLiteral(n.initializer)) out.timeouts.push(Number(n.initializer.text));
    ts.forEachChild(n, (c) => visit(c, inTry || ts.isTryStatement(n)));
  };
  visit(sf, false);
  return out;
}

function multisetMinus(a: string[], b: string[]): string[] {
  const left = [...b];
  return a.filter((x) => { const i = left.indexOf(x); if (i >= 0) { left.splice(i, 1); return false; } return true; });
}

export interface HealViolation { file: string; rule: string; detail: string }

export function checkPatch(root: string, app: string, base = 'HEAD'): { files: string[]; violations: HealViolation[] } {
  const ts = loadTypeScript(root);
  const prefix = `apps/${app}/`;
  // The workspace profile can raise retries for every app, so it is checked too.
  const changed = git(root, 'diff', '--name-only', base, '--', prefix, 'qe.config.ts').stdout.split('\n').map((s) => s.trim()).filter(Boolean);
  const untracked = git(root, 'ls-files', '--others', '--exclude-standard', '--', prefix).stdout.split('\n').map((s) => s.trim()).filter(Boolean);
  const files = [...new Set([...changed, ...untracked])].filter((f) => !/\/(results|auth|\.qeh|\.features-gen)\//.test(f)).sort();
  const v: HealViolation[] = [];
  for (const f of files) {
    const rel = f.startsWith(prefix) ? f.slice(prefix.length) : f;
    const now = existsSync(join(root, f)) ? readFileSync(join(root, f), 'utf8') : '';
    const before = git(root, 'show', `${base}:${f}`).stdout ?? '';
    if (/^tests\/(e2e|features|api)\//.test(rel) && !/@manual-edit/.test(now)) { v.push({ file: f, rule: 'rendered-file', detail: 'rendered tests are regenerated; change the step library or the case instead' }); continue; }
    if (/^cases\/.+\.case\.yaml$/.test(rel) && before) {
      const exp = (t: string) => (YAML.parse(t)?.steps ?? []).map((s: { expected?: string }) => s.expected ?? '');
      if (JSON.stringify(exp(before)) !== JSON.stringify(exp(now))) v.push({ file: f, rule: 'expected-value', detail: 'expected results in the case changed' });
      continue;
    }
    if (/(^|\/)(playwright|app|qe)\.config\.ts$/.test(rel)) {
      const num = (t: string, key: string) => [...t.matchAll(new RegExp(`${key}\\s*:\\s*[^,}]*?(\\d+)`, 'g'))].map((m) => Number(m[1]));
      for (const key of ['retries', 'local', 'ci', 'timeout']) if (Math.max(0, ...num(now, key)) > Math.max(0, ...num(before, key))) v.push({ file: f, rule: 'retries-or-timeouts', detail: `${key} increased` });
      continue;
    }
    if (!f.endsWith('.ts')) continue;
    v.push(...codeViolations(ts, f, before, now));
  }
  return { files, violations: v };
}

// Forbidden changes in test code (FR-HEAL-03): assertions may move to a new locator, never disappear or change.
export function codeViolations(ts: typeof TS, file: string, before: string, now: string): HealViolation[] {
  const v: HealViolation[] = [];
  const a = assertions(ts, before);
  const b = assertions(ts, now);
  const lost = multisetMinus(a.keys, b.keys);
  if (lost.length) v.push({ file, rule: 'assertion-removed-or-changed', detail: lost.slice(0, 5).join('; ') });
  if (b.inTry > a.inTry) v.push({ file, rule: 'try-catch-around-assertion', detail: `${b.inTry - a.inTry} assertion(s) newly inside try/catch` });
  if (Math.max(0, ...b.timeouts) > Math.max(0, ...a.timeouts)) v.push({ file, rule: 'longer-timeout', detail: `timeout ${Math.max(...b.timeouts)}ms added or raised` });
  for (const s of multisetMinus(b.skips, a.skips)) if (!/[A-Z][A-Z0-9]+-\d+|https?:\/\//.test(s)) v.push({ file, rule: 'skip-without-ticket', detail: s });
  return v;
}

export function healCheck(root: string, app: string, base?: string): PrimitiveResult {
  const { files, violations } = checkPatch(root, app, base);
  const checks: Check[] = violations.map((x) => ({ id: `heal:${x.rule}`, status: 'fail', message: `${x.file}: ${x.detail}` }));
  if (!checks.length) checks.push({ id: 'heal', status: 'ok', message: `${files.length} changed file(s) stay within the allowed changes` });
  return { primitive: 'heal check', status: worst(checks.map((c) => c.status)), data: { files, violations }, checks };
}

// ---- Delivery (FR-HEAL-05) ----

export async function healPr(root: string, app: string, caseId: string, reason: string): Promise<PrimitiveResult> {
  const dir = healDir(root, app, caseId);
  if ((await loadAppConfig(root, app)).approvals.heals === 'required') {
    const b = blocked('heal pr', [approvalNeed(`heal-${caseId}`, `Create a branch, commit and push the heal for ${caseId} (${reason})?`, `review the diff and apps/${app}/.qeh/heal/${caseId}/bundle.md first`)]);
    if (b) return b;
  }
  const state = readJson<{ attempts: number }>(join(dir, 'attempts.json')) ?? { attempts: 0 };
  if (state.attempts >= MAX_ATTEMPTS) return { primitive: 'heal pr', status: 'fail', errors: [`${caseId} has had ${MAX_ATTEMPTS} heal attempts; stop and report what was tried`] };
  const check = checkPatch(root, app);
  if (check.violations.length) return { primitive: 'heal pr', status: 'fail', errors: check.violations.map((x) => `${x.file}: ${x.rule}: ${x.detail}`) };
  if (!check.files.length) return { primitive: 'heal pr', status: 'fail', errors: ['nothing to deliver: no changed files under the app'] };
  writeIfChanged(join(dir, 'attempts.json'), json({ attempts: state.attempts + 1 }));
  const branch = `qeh/heal-${caseId.toLowerCase()}-${new Date().toISOString().slice(0, 10)}-${state.attempts + 1}`;
  if (git(root, 'checkout', '-b', branch).status !== 0) return { primitive: 'heal pr', status: 'fail', errors: [`could not create branch ${branch}`] };
  git(root, 'add', '--', ...check.files);
  const body = [`Heal for ${caseId} (attempt ${state.attempts + 1} of ${MAX_ATTEMPTS}).`, '', `Reason: ${reason}`, '', 'Changed files:', ...check.files.map((f) => `- ${f}`), '', `Evidence: apps/${app}/.qeh/heal/${caseId}/bundle.md`, '', 'qeh heal check passed: no assertion removed or changed, no expected value changed, no retries, timeouts or skips added.'].join('\n');
  const commit = git(root, 'commit', '-m', `heal(${caseId}): ${reason}`, '-m', body);
  if (commit.status !== 0) return { primitive: 'heal pr', status: 'fail', errors: [`commit failed: ${commit.stderr.trim()}`] };
  const hasRemote = git(root, 'remote').stdout.trim().length > 0;
  const gh = spawnSync('gh', ['--version'], { encoding: 'utf8' });
  if (!hasRemote || gh.status !== 0) return { primitive: 'heal pr', status: 'warn', data: { branch }, warnings: ['committed on a heal branch; push it and open a pull request (no remote or gh CLI)'] };
  if (git(root, 'push', '-u', 'origin', branch).status !== 0) return { primitive: 'heal pr', status: 'warn', data: { branch }, warnings: ['push failed; open the pull request by hand'] };
  const pr = spawnSync('gh', ['pr', 'create', '--title', `heal(${caseId}): ${reason}`, '--body', body, '--head', branch], { cwd: root, encoding: 'utf8' });
  return pr.status === 0 ? { primitive: 'heal pr', status: 'ok', data: { branch, pr: pr.stdout.trim() } } : { primitive: 'heal pr', status: 'warn', data: { branch }, warnings: [`gh pr create failed: ${pr.stderr.trim()}`] };
}
