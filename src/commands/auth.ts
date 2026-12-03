import { join } from 'node:path';
import { loadAppConfig } from '../config/load.ts';
import type { PrimitiveResult } from '../core/result.ts';
import { loadDotEnv } from '../core/secrets.ts';
import { interactiveSignIn } from '../discover/auth.ts';
import { playwrightLib } from '../discover/discover.ts';
import { guardTarget } from './guard.ts';

// Captures a role's session by hand (push/SMS/email MFA, SSO) without running discovery; run and the
// other scopes reuse it for auth.sessionHours.
export async function authLogin(root: string, opts: { app: string; env?: string; roles: string[] }): Promise<PrimitiveResult> {
  loadDotEnv(root);
  const cfg = await loadAppConfig(root, opts.app, { env: opts.env });
  const envName = cfg.defaultEnvironment;
  const env = cfg.environments[envName]!;
  for (const r of opts.roles) if (!cfg.roles[r]) return { primitive: 'auth login', status: 'fail', errors: [`role "${r}" is not defined in app.config.ts`] };
  const g = guardTarget(cfg, envName, env.baseUrl, 'navigate');
  if (g.status === 'fail') return { ...g, primitive: 'auth login' };
  if (!process.stdin.isTTY) return { primitive: 'auth login', status: 'fail', errors: ['auth login needs an interactive terminal'] };
  const loginUrl = new URL(cfg.discovery.loginUrl, env.baseUrl).href;
  const saved: string[] = [];
  for (const r of opts.roles) {
    process.stderr.write(`Interactive sign-in for role "${r}"\n`);
    const file = join('apps', opts.app, 'auth', `${r}.json`);
    await interactiveSignIn(playwrightLib(root).chromium, loginUrl, join(root, file));
    saved.push(file.replace(/\\/g, '/'));
  }
  return { primitive: 'auth login', status: 'ok', data: { env: envName, sessions: saved, validHours: cfg.auth.sessionHours } };
}
