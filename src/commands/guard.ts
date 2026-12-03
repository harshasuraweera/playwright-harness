import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { AppConfig, EnvironmentConfig } from '../config/schema.ts';
import type { Check, PrimitiveResult } from '../core/result.ts';
import { worst } from '../core/result.ts';

// ---- Secret scan (NFR-SEC-01, FR-CFG-04) ----

const SECRET_RULES: { id: string; re: RegExp }[] = [
  { id: 'private-key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { id: 'aws-access-key', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { id: 'github-token', re: /\b(?:ghp|gho|ghs|ghu|github_pat)_[A-Za-z0-9_]{20,}\b/ },
  { id: 'slack-token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/ },
  { id: 'api-key', re: /\bsk-[A-Za-z0-9_-]{20,}\b/ },
  { id: 'jwt', re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/ },
  // A credential-like key assigned a quoted literal that is not a secret reference.
  {
    id: 'literal-credential',
    re: /[\w-]*(?:password|passwd|secret|token|api[_-]?key|totp)[\w-]*["']?\s*[:=]\s*["'](?!(?:env|vault|aws-sm|azure-kv|gcp-sm):)[^"'\s]{4,}["']/i,
  },
];

const SKIP_DIRS = new Set(['node_modules', '.git', 'results', 'auth', 'knowledge', 'dist', 'test-results', 'playwright-report']);
const SKIP_FILES = new Set(['.env', 'package-lock.json']);
const TEXT_EXT = /\.(ts|js|mjs|cjs|json|ya?ml|md|feature|env\.example|example|txt|toml|xml|csv|html|groovy)$|^Jenkinsfile$|^\.[a-z-]+rc$/i;

export interface SecretFinding {
  file: string;
  line: number;
  rule: string;
}

function walk(root: string, dir: string, out: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(root, join(dir, entry.name), out);
    } else if (!SKIP_FILES.has(entry.name) && TEXT_EXT.test(entry.name)) {
      out.push(relative(root, join(dir, entry.name)));
    }
  }
}

export function stagedFiles(root: string): string[] {
  const out = execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACM'], { cwd: root, encoding: 'utf8' });
  return out.split('\n').map((s) => s.trim()).filter(Boolean);
}

export function scanSecrets(root: string, files?: string[]): SecretFinding[] {
  const list = files ?? (() => { const acc: string[] = []; walk(root, root, acc); return acc; })();
  const findings: SecretFinding[] = [];
  for (const file of list) {
    const abs = join(root, file);
    let text: string;
    try {
      if (statSync(abs).size > 2_000_000) continue;
      text = readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    text.split(/\r?\n/).forEach((line, i) => {
      for (const rule of SECRET_RULES) if (rule.re.test(line)) findings.push({ file, line: i + 1, rule: rule.id });
    });
  }
  return findings;
}

// Files that must never be committed (NFR-SEC-04).
export function forbiddenPaths(files: string[]): string[] {
  return files.filter((f) => {
    const p = f.replace(/\\/g, '/');
    return /(^|\/)\.env(\.(?!example$)[^/]+)?$/.test(p) || /(^|\/)apps\/[^/]+\/auth\//.test(p);
  });
}

export function guardScan(root: string, staged: boolean): PrimitiveResult<{ findings: SecretFinding[]; forbidden: string[] }> {
  const files = staged ? stagedFiles(root) : undefined;
  const findings = scanSecrets(root, files);
  const forbidden = staged ? forbiddenPaths(files ?? []) : [];
  const checks: Check[] = [
    ...findings.map((f) => ({
      id: `secret:${f.rule}`,
      status: 'fail' as const,
      message: `${f.file}:${f.line}`,
      hint: 'Move the value to .env or the CI secret store and reference it as env:NAME',
    })),
    ...forbidden.map((f) => ({ id: 'forbidden-path', status: 'fail' as const, message: `${f} must not be committed` })),
  ];
  if (checks.length === 0) checks.push({ id: 'secret-scan', status: 'ok', message: `no secrets found${staged ? ' in staged files' : ''}` });
  return { primitive: 'guard scan', status: worst(checks.map((c) => c.status)), data: { findings, forbidden }, checks };
}

// ---- Target and action policy (NFR-SAF-01, section 14) ----

export function allowedHosts(env: EnvironmentConfig): string[] {
  return [new URL(env.baseUrl).host, ...env.allowlist];
}

export function hostAllowed(env: EnvironmentConfig, url: string): boolean {
  const host = new URL(url).host;
  return allowedHosts(env).some((h) => (h.startsWith('*.') ? host.endsWith(h.slice(1)) : host === h));
}

export type Action = 'navigate' | 'submit' | 'discover' | 'security-passive' | 'security-active' | 'load';

export function actionAllowed(env: EnvironmentConfig, action: Action): { allowed: boolean; reason?: string } {
  switch (action) {
    case 'navigate':
    case 'discover':
    case 'security-passive':
      return { allowed: true };
    case 'submit':
      if (env.class === 'production') return { allowed: false, reason: 'form submits are refused in production-class environments' };
      if (!env.mutable) return { allowed: false, reason: 'environment is not marked mutable' };
      return { allowed: true };
    case 'security-active':
      if (env.class === 'production') return { allowed: false, reason: 'only passive security checks run in production' };
      return { allowed: false, reason: 'active security checks need a signed-off security-scope.yaml (not yet supported)' };
    case 'load':
      return env.class === 'production'
        ? { allowed: false, reason: 'heavy load is refused in production-class environments' }
        : { allowed: true };
  }
}

export function guardTarget(app: AppConfig, envName: string, url: string, action: Action): PrimitiveResult {
  const env = app.environments[envName];
  if (!env) return { primitive: 'guard target', status: 'fail', errors: [`unknown environment "${envName}"`] };
  const checks: Check[] = [];
  checks.push(
    hostAllowed(env, url)
      ? { id: 'allowlist', status: 'ok', message: `${new URL(url).host} is allowed` }
      : { id: 'allowlist', status: 'fail', message: `${new URL(url).host} is not in the allowlist (${allowedHosts(env).join(', ')})` },
  );
  const verdict = actionAllowed(env, action);
  checks.push({
    id: `action:${action}`,
    status: verdict.allowed ? 'ok' : 'fail',
    message: verdict.allowed ? `${action} allowed in ${env.class}` : verdict.reason!,
  });
  return { primitive: 'guard target', status: worst(checks.map((c) => c.status)), checks };
}
