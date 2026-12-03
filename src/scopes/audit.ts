import { mkdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { HARNESS_ROOT } from '../commands/init.ts';
import { guardTarget } from '../commands/guard.ts';
import { ensureSessions, newRunId, secretValues } from '../commands/run.ts';
import { scrubDir } from '../core/scrub.ts';
import { installedPlaywright } from '../commands/doctor.ts';
import { loadAppConfig } from '../config/load.ts';
import { json, writeIfChanged } from '../core/fsutil.ts';
import { type PrimitiveResult, worst } from '../core/result.ts';
import { loadDotEnv } from '../core/secrets.ts';
import { accessibility } from './accessibility.ts';
import { auditPages, loadModel, RESULT_SCHEMA_VERSION, type ScopeContext, type ScopeName, type ScopeResult, type ScopeSummary, writeScope } from './common.ts';
import { compatibility } from './compatibility.ts';
import { performance } from './performance.ts';
import { security } from './security.ts';
import { visual } from './visual.ts';
import { load } from './load.ts';

// Audit mode (M4): read-only scope verdicts with evidence, in the shared result schema.

export const AUDIT_SCOPES = ['performance', 'accessibility', 'compatibility', 'visual', 'security', 'load'] as const;
export type AuditScope = (typeof AUDIT_SCOPES)[number];

export interface AuditOptions {
  app: string;
  env?: string;
  scopes?: AuditScope[];
  updateBaselines?: boolean;
  grep?: string;
}

export async function audit(root: string, opts: AuditOptions): Promise<PrimitiveResult> {
  loadDotEnv(root);
  const cfg = await loadAppConfig(root, opts.app, { env: opts.env });
  const envName = cfg.defaultEnvironment;
  const env = cfg.environments[envName]!;
  const g = guardTarget(cfg, envName, env.baseUrl, 'navigate');
  if (g.status === 'fail') return { ...g, primitive: 'audit' };
  const appDir = join(root, 'apps', opts.app);
  // Configuration drives the audit: only enabled scopes run unless scopes are named explicitly.
  const enabled = AUDIT_SCOPES.filter((s) => cfg.scopes[s].enabled);
  const scopes = opts.scopes ?? enabled;
  if (!scopes.length) return { primitive: 'audit', status: 'warn', warnings: ['no audit scopes are enabled in app.config.ts; enable them under scopes or pass --scopes'] };
  const runId = newRunId();
  const runRoot = join(appDir, 'results', envName, runId);
  const scopeDir = (s: ScopeName) => { const d = join(runRoot, s); mkdirSync(d, { recursive: true }); return d; };
  const model = loadModel(appDir);
  const ctx: ScopeContext = { root, app: opts.app, appDir, cfg, envName, env, runId, scopeDir, pages: auditPages(cfg, model), ...(model ? { model } : {}) };
  const warnings = await ensureSessions(root, cfg, appDir);

  writeIfChanged(join(runRoot, 'manifest.json'), json({
    schemaVersion: RESULT_SCHEMA_VERSION, runId, startedAt: new Date().toISOString(), app: opts.app, env: envName, envClass: env.class, baseUrl: env.baseUrl,
    harness: JSON.parse(readFileSync(join(HARNESS_ROOT, 'package.json'), 'utf8')).version, playwright: installedPlaywright(root), node: process.versions.node,
    model: null, scopes, pages: ctx.pages, ci: !!process.env.CI,
  }));

  const summaries: ScopeSummary[] = [];
  for (const s of scopes) {
    const t0 = Date.now();
    let r: ScopeResult;
    try {
      r = s === 'performance' ? await performance(ctx)
        : s === 'accessibility' ? await accessibility(ctx)
        : s === 'compatibility' ? await compatibility(ctx, opts.grep)
        : s === 'visual' ? await visual(ctx, opts.updateBaselines)
        : s === 'load' ? await load(ctx)
        : await security(ctx);
    } catch (e) {
      r = { scope: s, verdict: 'fail', summary: `The ${s} scope failed to run: ${(e as Error).message.split('\n')[0]}`, findings: [] };
    }
    summaries.push(writeScope(ctx, r, Date.now() - t0));
  }

  // Scope evidence and compatibility traces are scrubbed like functional artifacts (FR-RES-05).
  const scrubbed = scrubDir(runRoot, secretValues(cfg));
  if (scrubbed.replacements) warnings.push(`scrubbed ${scrubbed.replacements} credential value(s) from ${scrubbed.files} artifact file(s)`);
  const overall = worst(summaries.map((x) => x.policyVerdict));
  const table = summaries.map((x) => `| ${x.scope} | ${x.policyVerdict} | ${x.policy} | ${x.counts.high} | ${x.counts.medium} | ${x.counts.low} | ${(x.durationMs / 1000).toFixed(0)}s |`);
  writeIfChanged(join(runRoot, 'summary.json'), json({ schemaVersion: RESULT_SCHEMA_VERSION, runId, app: opts.app, env: envName, verdict: overall, scopes: summaries.map(({ findings: _f, ...rest }) => rest) }));
  writeIfChanged(join(runRoot, 'summary.md'), [`# Audit ${opts.app} / ${envName} / ${runId}: ${overall.toUpperCase()}`, '', '| Scope | Verdict | Policy | High | Medium | Low | Time |', '| --- | --- | --- | --- | --- | --- | --- |', ...table, '', ...summaries.map((x) => `- ${x.scope}: ${x.summary}`), ''].join('\n'));
  writeIfChanged(join(appDir, 'results', 'history', `${runId}.json`), json({ runId, kind: 'audit', verdict: overall, scopes: summaries.map((x) => ({ scope: x.scope, verdict: x.policyVerdict, counts: x.counts })) }));

  return {
    primitive: 'audit',
    status: overall,
    data: { runId, verdict: overall, scopes: summaries.map((x) => ({ scope: x.scope, verdict: x.policyVerdict, counts: x.counts })) },
    checks: summaries.map((x) => ({ id: x.scope, status: x.policyVerdict, message: `${x.summary} (${x.counts.high} high, ${x.counts.medium} medium, ${x.counts.low} low)` })),
    warnings,
    artifacts: [relative(root, join(runRoot, 'summary.md'))],
  };
}
