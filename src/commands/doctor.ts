import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { listApps, loadAppConfig, loadWorkspaceConfig } from '../config/load.ts';
import { CONFIG_SCHEMA_VERSION } from '../config/schema.ts';
import { type Check, type PrimitiveResult, worst } from '../core/result.ts';
import { collectSecretRefs, loadDotEnv } from '../core/secrets.ts';
import { kbStatus } from '../kb/status.ts';
import { lockStatus } from '../upgrade/upgrade.ts';
import { scanSecrets } from './guard.ts';

const REQUIRED_APP_PATHS = ['app.config.ts', 'playwright.config.ts', 'tests/seed.spec.ts', 'cases', 'model', 'inputs', 'data', 'results'];
const GITIGNORE_MUST = ['.env', 'auth/', '**/results/*'];

export function installedPlaywright(root: string): string | undefined {
  try {
    const req = createRequire(join(root, 'package.json'));
    return JSON.parse(readFileSync(req.resolve('@playwright/test/package.json'), 'utf8')).version;
  } catch {
    return undefined;
  }
}

export async function doctor(root: string): Promise<PrimitiveResult> {
  const checks: Check[] = [];
  const add = (c: Check) => checks.push(c);

  const major = Number(process.versions.node.split('.')[0]);
  add(major >= 22
    ? { id: 'node', status: 'ok', message: `Node ${process.versions.node}` }
    : { id: 'node', status: 'fail', message: `Node ${process.versions.node} is too old`, hint: 'Current Playwright needs Node 22 or newer' });

  try {
    const ws = await loadWorkspaceConfig(root);
    const sv = ws.schemaVersion ?? CONFIG_SCHEMA_VERSION;
    add(sv === CONFIG_SCHEMA_VERSION
      ? { id: 'workspace-config', status: 'ok', message: 'qe.config.ts is valid' }
      : { id: 'workspace-config', status: 'fail', message: `schemaVersion ${sv} is not supported`, hint: 'Run "qeh upgrade"' });
  } catch (e) {
    add({ id: 'workspace-config', status: 'fail', message: (e as Error).message });
  }

  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const pinned: string | undefined = pkg.devDependencies?.['@playwright/test'];
  const installed = installedPlaywright(root);
  if (!installed) add({ id: 'playwright', status: 'fail', message: '@playwright/test is not installed', hint: 'Run "npm install"' });
  else if (pinned && !/^\d+\.\d+\.\d+$/.test(pinned)) add({ id: 'playwright', status: 'warn', message: `@playwright/test is not pinned exactly (${pinned})`, hint: 'Pin an exact version (NFR-DET-01)' });
  else if (pinned && pinned !== installed) add({ id: 'playwright', status: 'fail', message: `installed ${installed} differs from pinned ${pinned}`, hint: 'Run "npm install"' });
  else add({ id: 'playwright', status: 'ok', message: `@playwright/test ${installed}` });

  add(existsSync(join(root, 'package-lock.json'))
    ? { id: 'lockfile', status: 'ok', message: 'package-lock.json present' }
    : { id: 'lockfile', status: 'warn', message: 'no lockfile', hint: 'Run "npm install" and commit package-lock.json' });

  const lock = lockStatus(root);
  add({ id: 'harness-version', status: lock.status, message: lock.message });

  const kb = kbStatus(root);
  add({ id: 'kb', status: kb.status, message: kb.message, hint: kb.status === 'ok' ? undefined : 'Run "qeh kb refresh"' });

  const gitignore = existsSync(join(root, '.gitignore')) ? readFileSync(join(root, '.gitignore'), 'utf8') : '';
  const missing = GITIGNORE_MUST.filter((p) => !gitignore.split(/\r?\n/).some((l) => l.trim() === p));
  add(missing.length === 0
    ? { id: 'gitignore', status: 'ok', message: 'secrets, sessions and raw results are git-ignored' }
    : { id: 'gitignore', status: 'fail', message: `.gitignore is missing ${missing.join(', ')}` });

  loadDotEnv(root);
  const apps = listApps(root);
  if (apps.length === 0) add({ id: 'apps', status: 'fail', message: 'no applications under apps/', hint: 'Run "qeh app add <name> --url <url>"' });
  for (const name of apps) {
    const appDir = join(root, 'apps', name);
    const absent = REQUIRED_APP_PATHS.filter((p) => !existsSync(join(appDir, p)));
    add(absent.length === 0
      ? { id: `app:${name}:layout`, status: 'ok', message: 'layout complete' }
      : { id: `app:${name}:layout`, status: 'fail', message: `missing ${absent.join(', ')}` });
    try {
      const cfg = await loadAppConfig(root, name);
      add({ id: `app:${name}:config`, status: 'ok', message: `valid; style ${cfg.style}, environments ${Object.keys(cfg.environments).join(', ')}` });
      const unset = [...new Set(collectSecretRefs(cfg.roles))].filter((r) => r.startsWith('env:') && !process.env[r.slice(4)]);
      add(unset.length === 0
        ? { id: `app:${name}:secrets`, status: 'ok', message: 'all referenced secrets resolve' }
        : { id: `app:${name}:secrets`, status: 'warn', message: `unset: ${unset.join(', ')}`, hint: 'Add them to .env (see .env.example)' });
    } catch (e) {
      add({ id: `app:${name}:config`, status: 'fail', message: (e as Error).message });
    }
  }

  const findings = scanSecrets(root);
  add(findings.length === 0
    ? { id: 'secret-scan', status: 'ok', message: 'no literal secrets in the workspace' }
    : { id: 'secret-scan', status: 'fail', message: `${findings.length} possible secret(s), first at ${findings[0]!.file}:${findings[0]!.line}`, hint: 'Run "qeh guard scan" for details' });

  return { primitive: 'doctor', status: worst(checks.map((c) => c.status)), checks };
}
