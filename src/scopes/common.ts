import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { AppConfig, EnvironmentConfig } from '../config/schema.ts';
import { json, readJson, writeIfChanged } from '../core/fsutil.ts';
import type { Status } from '../core/result.ts';
import type { AppModel } from '../discover/infer.ts';

// One result schema for every scope and every CI provider (FR-RES-04).
export const RESULT_SCHEMA_VERSION = 1;
export type Severity = 'info' | 'low' | 'medium' | 'high';
export type ScopeName = 'functional' | 'api' | 'performance' | 'accessibility' | 'compatibility' | 'visual' | 'security' | 'load';

export interface Finding {
  id: string; // stable key, e.g. "a11y:color-contrast:/cart:main p"
  severity: Severity;
  title: string;
  page?: string;
  detail?: string;
  standard?: string; // WCAG criterion, OWASP Top 10 or ASVS reference
  evidence?: Record<string, unknown>;
  baselined?: boolean; // accepted in a baseline file (accessibility, visual)
}

export interface ScopeResult {
  scope: ScopeName;
  verdict: Status;
  summary: string;
  metrics?: Record<string, unknown>;
  findings: Finding[];
  artifacts?: string[];
  notes?: string[];
}

export interface ScopeSummary extends ScopeResult {
  schemaVersion: number;
  runId: string;
  app: string;
  env: string;
  policy: 'fail' | 'warn';
  policyVerdict: Status; // the verdict after applying the policy: what CI acts on
  counts: Record<Severity, number>;
  durationMs: number;
}

export interface AuditPage { path: string; role?: string }

export interface ScopeContext {
  root: string;
  app: string;
  appDir: string;
  cfg: AppConfig;
  envName: string;
  env: EnvironmentConfig;
  runId: string;
  scopeDir: (scope: ScopeName) => string;
  pages: AuditPage[];
  model?: AppModel;
}

export const SEVERITY_RANK: Record<Severity, number> = { info: 0, low: 1, medium: 2, high: 3 };

// Default audit targets: every discovered route that some role can open, as its least-privileged role.
export function auditPages(cfg: AppConfig, model: AppModel | undefined): AuditPage[] {
  if (cfg.audit.pages.length) return cfg.audit.pages;
  if (!model) return [{ path: '/' }];
  const reach = (r: string) => Object.values(model.access).filter((a) => a[r] === 'ok').length;
  const out: AuditPage[] = [];
  for (const [path, access] of Object.entries(model.access)) {
    const page = model.pages[path];
    if (!page || page.type === 'error') continue;
    const ok = Object.keys(access).filter((r) => access[r] === 'ok').sort((a, b) => (a === 'anonymous' ? -1 : b === 'anonymous' ? 1 : reach(a) - reach(b) || a.localeCompare(b)));
    if (!ok.length) continue;
    out.push({ path: page.sample, ...(ok[0] !== 'anonymous' ? { role: ok[0] } : {}) });
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

export function sessionFile(ctx: ScopeContext, role?: string): string | undefined {
  if (!role) return undefined;
  const f = join(ctx.appDir, 'auth', `${role}.json`);
  if (!existsSync(f)) throw new Error(`no session for role "${role}"; set its credentials in .env, or for SSO/MFA run \`npx qeh auth login --app ${ctx.app} --role ${role}\``);
  return f;
}

export function counts(findings: Finding[]): Record<Severity, number> {
  const c: Record<Severity, number> = { info: 0, low: 0, medium: 0, high: 0 };
  for (const f of findings) if (!f.baselined) c[f.severity]++;
  return c;
}

export function writeScope(ctx: ScopeContext, r: ScopeResult, durationMs: number): ScopeSummary {
  const policy = ctx.cfg.policy[r.scope];
  const summary: ScopeSummary = {
    schemaVersion: RESULT_SCHEMA_VERSION, runId: ctx.runId, app: ctx.app, env: ctx.envName,
    ...r, findings: [...r.findings].sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || a.id.localeCompare(b.id)),
    policy, policyVerdict: r.verdict === 'fail' && policy === 'warn' ? 'warn' : r.verdict, counts: counts(r.findings), durationMs,
  };
  const dir = ctx.scopeDir(r.scope);
  writeIfChanged(join(dir, 'summary.json'), json(summary));
  const lines = [
    `# ${r.scope}: ${summary.policyVerdict.toUpperCase()}`, '', r.summary, '',
    `Findings: ${summary.counts.high} high, ${summary.counts.medium} medium, ${summary.counts.low} low, ${summary.counts.info} info${r.findings.some((f) => f.baselined) ? `; ${r.findings.filter((f) => f.baselined).length} accepted in the baseline` : ''}.`, '',
  ];
  if (summary.findings.length) {
    lines.push('| Severity | Finding | Page | Standard | Detail |', '| --- | --- | --- | --- | --- |');
    for (const f of summary.findings.slice(0, 200)) lines.push(`| ${f.baselined ? `${f.severity} (baselined)` : f.severity} | ${f.title.replace(/\|/g, '\\|')} | ${f.page ? `\`${f.page}\`` : '-'} | ${f.standard ?? '-'} | ${(f.detail ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ').slice(0, 200)} |`);
    lines.push('');
  }
  for (const n of r.notes ?? []) lines.push(`> ${n}`, '');
  writeIfChanged(join(dir, 'summary.md'), lines.join('\n'));
  return summary;
}

export function verdictFrom(findings: Finding[], failAt: Severity, warnAt: Severity = 'low'): Status {
  const live = findings.filter((f) => !f.baselined);
  if (live.some((f) => SEVERITY_RANK[f.severity] >= SEVERITY_RANK[failAt])) return 'fail';
  if (live.some((f) => SEVERITY_RANK[f.severity] >= SEVERITY_RANK[warnAt])) return 'warn';
  return 'ok';
}

export const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

export function loadModel(appDir: string): AppModel | undefined {
  return readJson<AppModel>(join(appDir, 'model', 'app-model.json'));
}
