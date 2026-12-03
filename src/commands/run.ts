import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { loadAppConfig } from '../config/load.ts';
import type { AppConfig } from '../config/schema.ts';
import type { PrimitiveResult, Status } from '../core/result.ts';
import { collectSecretRefs, loadDotEnv } from '../core/secrets.ts';
import { scrubDir } from '../core/scrub.ts';
import { installedPlaywright } from './doctor.ts';
import { guardTarget } from './guard.ts';
import { computeImpact, type Impact, impactGrep } from './impact.ts';
import type { Finding } from '../scopes/common.ts';
import { HARNESS_ROOT } from './init.ts';
import { credentialsFor, freshSession, interactiveSignIn, roleSecretNeeds, signIn } from '../discover/auth.ts';
import { playwrightLib } from '../discover/discover.ts';
import { approvalNeed, blocked } from '../core/needs.ts';
import type { AppModel } from '../discover/infer.ts';
import { readJson } from '../core/fsutil.ts';

export const RESULT_SCHEMA_VERSION = 1;

export interface RunOptions {
  app: string;
  env?: string;
  style?: string;
  profile?: string;
  project?: string[];
  grep?: string;
  shard?: string;
  repeatEach?: number;
  impact?: string; // base ref for impact selection, e.g. origin/main
  shuffle?: boolean | string; // true: random seed; a string or number: that seed
  interactive?: boolean; // sign in by hand when a role's session is missing (push/SMS MFA, SSO)
  extra: string[];
}

export interface RunSummary {
  schemaVersion: number;
  runId: string;
  app: string;
  env: string;
  scope: string;
  verdict: Status;
  stats: { passed: number; failed: number; flaky: number; skipped: number; durationMs: number };
  // Unified fields shared with every scope summary (see scopes/common.ts).
  summary: string;
  findings: Finding[];
  policy: 'fail' | 'warn';
  policyVerdict: Status;
  counts: Record<'info' | 'low' | 'medium' | 'high', number>;
  durationMs: number;
  scrubbed?: { files: number; replacements: number };
}

// Values behind the secret references in config, for exact-match scrubbing of artifacts.
export function secretValues(cfg: AppConfig): string[] {
  return collectSecretRefs({ roles: cfg.roles, trackers: cfg.trackers }).filter((r) => r.startsWith('env:')).map((r) => process.env[r.slice(4)] ?? '').filter(Boolean);
}

// Run IDs avoid long digit runs so the card-number redaction never masks them.
export function newRunId(now = new Date()): string {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  return `${stamp}-${randomBytes(2).toString('hex')}`;
}

function gitSha(root: string): string | undefined {
  const res = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
  return res.status === 0 ? res.stdout.trim() : undefined;
}

function grepFor(cfg: AppConfig, opts: RunOptions): string | undefined {
  if (opts.grep) return opts.grep;
  if (!opts.profile) return undefined;
  const profile = cfg.profiles[opts.profile];
  if (!profile) throw new Error(`unknown profile "${opts.profile}"; defined: ${Object.keys(cfg.profiles).join(', ')}`);
  return profile.tags?.length ? profile.tags.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') : undefined;
}

function prune(envDir: string, keep: number): void {
  const runs = readdirSync(envDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  for (const old of runs.slice(0, Math.max(0, runs.length - keep))) rmSync(join(envDir, old), { recursive: true, force: true });
}

// Runs Playwright Test for an app (compiling Gherkin first when the style includes it). Shared by the
// functional run and the compatibility scope, which adds QEH_ALL_BROWSERS for the full matrix.
export async function playwrightRun(root: string, cfg: AppConfig, appDir: string, runDir: string, args: string[], extraEnv: Record<string, string> = {}): Promise<{ status: number | null; error?: string }> {
  const req = createRequire(join(root, 'package.json'));
  const cli = req.resolve('@playwright/test/cli');
  const childEnv = { ...process.env, QEH_ENV: cfg.defaultEnvironment, QEH_RUN_DIR: runDir, QEH_RUN_ID: basename(dirname(runDir)), QEH_RESOLVED: JSON.stringify(cfg), ...extraEnv };
  const config = join(appDir, 'playwright.config.ts');
  const full = args[0] === 'test' ? args : ['test', '--config', config, ...args];
  // Gherkin features compile to Playwright specs first (playwright-bdd), deterministically and without an LLM.
  if (cfg.style !== 'playwright' && existsSync(join(appDir, 'tests', 'features'))) {
    const bddgen = join(dirname(req.resolve('playwright-bdd/package.json')), 'dist', 'cli', 'index.js');
    const gen = spawnSync(process.execPath, [bddgen, 'test', '-c', config], { cwd: appDir, stdio: 'inherit', env: childEnv });
    if (gen.status !== 0) return { status: gen.status, error: 'bddgen could not compile the feature files (see output above)' };
  }
  const proc = spawnSync(process.execPath, [cli, ...full], { cwd: appDir, stdio: 'inherit', env: childEnv });
  return { status: proc.status };
}

// One storageState per role, created once before the run and reused while fresh (FR-FUN-02, FR-DATA-07).
// A role without a session fails the run in CI (tests would otherwise run signed out); locally it warns,
// or with interactive: true a person signs in by hand in a visible browser.
export async function ensureSessions(root: string, cfg: AppConfig, appDir: string, opts: { interactive?: boolean } = {}): Promise<string[]> {
  const roles = Object.keys(cfg.roles);
  if (!roles.length) return [];
  const warnings: string[] = [];
  const env = cfg.environments[cfg.defaultEnvironment]!;
  // A session file can be recent and still dead (server restart, logout elsewhere): verify it on a page
  // that discovery found to require sign-in, and sign in again when it no longer works.
  const model = readJson<AppModel>(join(appDir, 'model', 'app-model.json'));
  const guardedFor = (role: string) => Object.entries(model?.access ?? {}).find(([, a]) => a.anonymous === 'login' && a[role] === 'ok');
  const browser = await playwrightLib(root).chromium.launch();
  try {
    const stale: string[] = [];
    for (const r of roles) {
      const file = join(appDir, 'auth', `${r}.json`);
      if (!freshSession(file, cfg.auth.sessionHours)) { stale.push(r); continue; }
      const [path] = guardedFor(r) ?? [];
      if (!path) continue;
      const ctx = await browser.newContext({ storageState: file });
      try {
        const page = await ctx.newPage();
        const sample = model!.pages[path]?.sample ?? path;
        await page.goto(new URL(sample, env.baseUrl).href);
        if (new URL(page.url()).pathname !== sample || (await page.locator('input[type="password"]').count())) { rmSync(file, { force: true }); stale.push(r); }
      } finally {
        await ctx.close();
      }
    }
    const loginUrl = new URL(cfg.discovery.loginUrl, env.baseUrl).href;
    for (const r of stale) {
      const file = join(appDir, 'auth', `${r}.json`);
      try {
        const ctx = await signIn(browser, loginUrl, credentialsFor(cfg.roles[r]!, r), file, cfg.auth.sessionHours);
        await ctx.close();
      } catch (e) {
        const reason = `role ${r}: no session (${(e as Error).message})`;
        if (opts.interactive && process.stdin.isTTY) {
          process.stderr.write(`${reason}
Interactive sign-in for role "${r}"
`);
          await interactiveSignIn(playwrightLib(root).chromium, loginUrl, file);
        } else if (process.env.CI) {
          throw new Error(`${reason}; capture one with \`npx qeh auth login --app ${cfg.name} --role ${r}\` and provide apps/<app>/auth/${r}.json to the pipeline`);
        } else {
          warnings.push(`${reason}; run \`npx qeh auth login --app ${cfg.name} --role ${r}\` or \`npx qeh run --interactive\``);
        }
      }
    }
  } finally {
    await browser.close();
  }
  return warnings;
}

export async function run(root: string, opts: RunOptions): Promise<PrimitiveResult<RunSummary>> {
  loadDotEnv(root);
  const cfg = await loadAppConfig(root, opts.app, { env: opts.env, style: opts.style });
  const envName = cfg.defaultEnvironment;
  const env = cfg.environments[envName]!;

  const guard = guardTarget(cfg, envName, env.baseUrl, 'navigate');
  if (guard.status === 'fail') return { ...guard, primitive: 'run' } as PrimitiveResult<RunSummary>;
  const appDir = join(root, 'apps', opts.app);
  const unsigned = Object.keys(cfg.roles).filter((r) => !freshSession(join(appDir, 'auth', `${r}.json`), cfg.auth.sessionHours));
  if (env.class === 'production') {
    const b = blocked('run', [approvalNeed(`run-production-${envName}`, `${envName} is a production-class environment and functional tests may submit forms or change data. Run them anyway?`, 'confirm the selected tests are read-only or use production-safe data')]);
    if (b) return b as PrimitiveResult<RunSummary>;
  }
  const missing = opts.interactive ? undefined : blocked('run', roleSecretNeeds(cfg.roles, unsigned));
  if (missing) return missing as PrimitiveResult<RunSummary>;

  const runId = newRunId();
  const scope = 'functional';
  const envDir = join(appDir, 'results', envName);
  const runDir = join(envDir, runId, scope);
  mkdirSync(runDir, { recursive: true });

  let grep = grepFor(cfg, opts);
  // Impact selection adds the cases a change affects to the profile's own selection (FR-EXE-06).
  let impact: Impact | undefined;
  if (opts.impact) {
    impact = computeImpact(root, cfg, opts.impact);
    const extra = impactGrep(impact);
    if (impact.broad) grep = opts.grep; // a workspace- or app-wide change runs the whole profile
    else if (extra) grep = grep ? `${grep}|${extra}` : extra;
  }
  const args = ['test', '--config', join(appDir, 'playwright.config.ts')];
  for (const p of opts.project ?? []) args.push('--project', p);
  if (grep) args.push('--grep', grep);
  if (opts.shard) args.push('--shard', opts.shard);
  if (opts.repeatEach) args.push('--repeat-each', String(opts.repeatEach));
  // Random order with a recorded seed exposes hidden dependencies and reproduces exactly (FR-EXE-02, NFR-DET-02).
  const shuffleSeed = opts.shuffle === undefined ? undefined : opts.shuffle === true ? String(randomBytes(4).readUInt32BE(0)) : String(opts.shuffle);
  if (shuffleSeed) args.push('--shuffle', shuffleSeed);
  args.push(...opts.extra);

  const manifest = {
    schemaVersion: RESULT_SCHEMA_VERSION,
    runId,
    startedAt: new Date().toISOString(),
    app: opts.app,
    env: envName,
    envClass: env.class,
    baseUrl: env.baseUrl,
    gitSha: gitSha(root),
    harness: JSON.parse(readFileSync(join(HARNESS_ROOT, 'package.json'), 'utf8')).version,
    playwright: installedPlaywright(root),
    node: process.versions.node,
    kb: null,
    model: null, // no LLM in the execution path (G7)
    scopes: [scope],
    profile: opts.profile ?? null,
    projects: opts.project ?? [],
    grep: grep ?? null,
    impact: impact ? { base: impact.base, cases: impact.cases, tags: impact.tags, broad: impact.broad, reasons: impact.reasons } : null,
    shard: opts.shard ?? null,
    shuffleSeed: shuffleSeed ?? null,
    ci: !!process.env.CI,
    command: ['playwright', ...args.map((a) => (a.startsWith(root) ? relative(root, a) : a))],
  };
  writeFileSync(join(envDir, runId, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

  const sessionWarnings = await ensureSessions(root, cfg, appDir, { interactive: opts.interactive });
  const proc = await playwrightRun(root, cfg, appDir, runDir, args);
  if (proc.error) return { primitive: 'run', status: 'fail', errors: [proc.error] };

  const summary = summarizeFunctional(root, cfg, opts.app, envDir, runId, runDir, proc.status);
  const verdict = summary.verdict;

  return {
    primitive: 'run',
    status: verdict,
    data: summary,
    ...(sessionWarnings.length ? { warnings: sessionWarnings } : {}),
    artifacts: [join(runDir, 'report', 'index.html'), join(runDir, 'junit.xml'), join(runDir, 'summary.md')].map((f) => relative(root, f)),
  };
}

// Reads Playwright's JSON report into the unified summary, writes summary files and history, prunes old runs.
export function summarizeFunctional(root: string, cfg: AppConfig, app: string, envDir: string, runId: string, runDir: string, exitStatus: number | null): RunSummary {
  const appDir = join(root, 'apps', app);
  const envName = cfg.defaultEnvironment;
  const scope = 'functional';
  // Tokens and credentials leave no trace in artifacts (FR-RES-05): scrub before summarising or uploading.
  const scrubbed = scrubDir(join(appDir, 'results', envName, runId), secretValues(cfg));
  const report = join(runDir, 'results.json');
  const stats = { passed: 0, failed: 0, flaky: 0, skipped: 0, durationMs: 0 };
  const findings: RunSummary['findings'] = [];
  if (existsSync(report)) {
    const r = JSON.parse(readFileSync(report, 'utf8'));
    const s = r.stats ?? {};
    Object.assign(stats, { passed: s.expected ?? 0, failed: s.unexpected ?? 0, flaky: s.flaky ?? 0, skipped: s.skipped ?? 0, durationMs: Math.round(s.duration ?? 0) });
    // Failed and flaky tests as findings, so every scope reports the same shape (FR-RES-04).
    const walk = (suites: any[] = []): void => {
      for (const su of suites) {
        for (const sp of su.specs ?? []) for (const t of sp.tests ?? []) {
          if (t.status === 'unexpected' || t.status === 'flaky') findings.push({ id: `test:${t.projectName}:${sp.file}:${sp.title}`, severity: t.status === 'flaky' ? 'low' : 'high', title: `${t.status === 'flaky' ? 'Flaky' : 'Failed'}: ${sp.title}`, detail: `${t.projectName}: ${String(t.results?.at(-1)?.error?.message ?? '').replace(/\u001b\[[0-9;]*m/g, '').split('\n')[0]!.slice(0, 300)}` });
        }
        walk(su.suites);
      }
    };
    walk(r.suites);
  }
  // A test that passes only on retry is flaky and reported, never hidden (FR-EXE-03).
  const verdict: Status = exitStatus !== 0 || stats.failed > 0 ? 'fail' : stats.flaky > 0 ? 'warn' : 'ok';
  const policy = cfg.policy.functional;
  const summary: RunSummary = {
    schemaVersion: RESULT_SCHEMA_VERSION, runId, app, env: envName, scope, verdict, stats,
    summary: `${stats.passed} passed, ${stats.failed} failed, ${stats.flaky} flaky, ${stats.skipped} skipped`,
    findings, policy, policyVerdict: verdict === 'fail' && policy === 'warn' ? 'warn' : verdict,
    counts: { info: 0, low: findings.filter((f) => f.severity === 'low').length, medium: 0, high: findings.filter((f) => f.severity === 'high').length },
    durationMs: stats.durationMs,
    scrubbed,
  };

  writeFileSync(join(runDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
  writeFileSync(
    join(runDir, 'summary.md'),
    [
      `# ${app} / ${envName} / ${runId}`,
      '',
      `| Scope | Verdict | Passed | Failed | Flaky | Skipped | Duration |`,
      `| --- | --- | --- | --- | --- | --- | --- |`,
      `| ${scope} | ${verdict} | ${stats.passed} | ${stats.failed} | ${stats.flaky} | ${stats.skipped} | ${(stats.durationMs / 1000).toFixed(1)}s |`,
      '',
    ].join('\n'),
  );
  const historyDir = join(appDir, 'results', 'history');
  mkdirSync(historyDir, { recursive: true });
  writeFileSync(join(historyDir, `${runId}.json`), JSON.stringify({ ...summary, manifest: `../${envName}/${runId}/manifest.json` }, null, 2) + '\n');
  prune(envDir, cfg.results.keepRuns);
  return summary;
}

// Merges sharded blob reports into one run (FR-REP-02, FR-CI-05): HTML, JUnit, JSON and the unified summary.
export async function mergeShards(root: string, app: string, from: string): Promise<PrimitiveResult<RunSummary>> {
  const cfg = await loadAppConfig(root, app);
  const appDir = join(root, 'apps', app);
  // CI artifact downloads keep folder structure (all-blobs/<run>/functional/blob/report-1.zip), so search
  // recursively and gather the blobs into one flat folder, which is what merge-reports reads.
  const found: string[] = [];
  const walk = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith('.zip')) found.push(p); } };
  if (existsSync(from)) walk(resolve(from));
  if (!found.length) return { primitive: 'results merge', status: 'fail', errors: [`no blob reports (*.zip) under ${from}`] };
  const flat = join(appDir, '.qeh', 'merge-blobs');
  rmSync(flat, { recursive: true, force: true });
  mkdirSync(flat, { recursive: true });
  const blobs = found.map((p, i) => { const name = `${String(i).padStart(3, '0')}-${basename(p)}`; copyFileSync(p, join(flat, name)); return name; });
  const runId = newRunId();
  const envDir = join(appDir, 'results', cfg.defaultEnvironment);
  const runDir = join(envDir, runId, 'functional');
  mkdirSync(runDir, { recursive: true });
  writeFileSync(join(envDir, runId, 'manifest.json'), JSON.stringify({ schemaVersion: RESULT_SCHEMA_VERSION, runId, app, env: cfg.defaultEnvironment, merged: blobs.sort(), gitSha: gitSha(root), playwright: installedPlaywright(root), ci: !!process.env.CI }, null, 2) + '\n');
  const cli = createRequire(join(root, 'package.json')).resolve('@playwright/test/cli');
  const proc = spawnSync(process.execPath, [cli, 'merge-reports', '--config', join(appDir, 'playwright.config.ts'), flat], {
    cwd: appDir, stdio: 'inherit', env: { ...process.env, QEH_RUN_DIR: runDir, QEH_MERGE: '1', QEH_RESOLVED: JSON.stringify(cfg) },
  });
  if (proc.status !== 0 && !existsSync(join(runDir, 'results.json'))) return { primitive: 'results merge', status: 'fail', errors: ['playwright merge-reports failed'] };
  const summary = summarizeFunctional(root, cfg, app, envDir, runId, runDir, 0);
  return { primitive: 'results merge', status: summary.policyVerdict, data: summary, artifacts: [join(runDir, 'report', 'index.html'), join(runDir, 'junit.xml'), join(runDir, 'summary.md')].map((f) => relative(root, f)) };
}
