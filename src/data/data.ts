import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import YAML from 'yaml';
import { actionAllowed } from '../commands/guard.ts';
import { ensureSessions } from '../commands/run.ts';
import { loadAppConfig } from '../config/load.ts';
import type { AppConfig } from '../config/schema.ts';
import { writeIfChanged } from '../core/fsutil.ts';
import { type Check, type PrimitiveResult, worst } from '../core/result.ts';
import { loadDotEnv } from '../core/secrets.ts';
import { DATA_PREFIX } from '../data-runtime.ts';
import { playwrightLib } from '../discover/discover.ts';

// Test-data primitives: sweep leftovers (FR-DATA-03), seed and reset (FR-DATA-05), catalog (FR-DATA-06).
// Every data change is refused in production-class and non-mutable environments.

async function context(root: string, cfg: AppConfig): Promise<{ guard?: string; env: AppConfig['environments'][string] }> {
  const env = cfg.environments[cfg.defaultEnvironment]!;
  const allowed = actionAllowed(env, 'submit');
  return allowed.allowed ? { env } : { env, guard: `refused in ${cfg.defaultEnvironment}: ${allowed.reason}` };
}

// Names from uniqueName() embed the run ID, which starts with a UTC timestamp: qeh-20261203T064149Z-...
export function createdAt(name: string): Date | undefined {
  const m = /^qeh-(?:local)?(\d{8}T\d{6}Z)/.exec(name);
  if (!m) return undefined;
  const s = m[1]!;
  return new Date(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T${s.slice(9, 11)}:${s.slice(11, 13)}:${s.slice(13, 15)}Z`);
}

export async function sweep(root: string, app: string, opts: { olderThanHours?: number; dryRun: boolean }): Promise<PrimitiveResult> {
  loadDotEnv(root);
  const cfg = await loadAppConfig(root, app);
  const { env, guard } = await context(root, cfg);
  if (guard && !opts.dryRun) return { primitive: 'data sweep', status: 'fail', errors: [guard] };
  if (!cfg.data.sweep.length) return { primitive: 'data sweep', status: 'warn', warnings: ['no data.sweep targets configured in app.config.ts'] };
  const hours = opts.olderThanHours ?? cfg.data.olderThanHours;
  const cutoff = Date.now() - hours * 3600_000;
  const appDir = join(root, 'apps', app);
  await ensureSessions(root, cfg, appDir);
  const pw = playwrightLib(root);
  const checks: Check[] = [];
  const browser = await pw.chromium.launch();
  try {
    for (const t of cfg.data.sweep) {
      const state = t.role ? join(appDir, 'auth', `${t.role}.json`) : undefined;
      const ctx = await browser.newContext({ baseURL: env.baseUrl, ...(state && existsSync(state) ? { storageState: state } : {}) });
      try {
        const listPath = t.list.slice(4).replace(/^\//, '');
        const res = await ctx.request.get(listPath, { failOnStatusCode: false });
        if (!res.ok()) { checks.push({ id: `sweep:${t.list}`, status: 'fail', message: `${t.list} returned ${res.status()}` }); continue; }
        const body = await res.json();
        const items: Record<string, unknown>[] = Array.isArray(body) ? body : (Object.values(body).find(Array.isArray) as Record<string, unknown>[]) ?? [];
        const stale = items.filter((i) => {
          const name = String(i[t.nameField] ?? '');
          const at = createdAt(name);
          return name.startsWith(DATA_PREFIX) && (!at || at.getTime() < cutoff);
        });
        let removed = 0;
        const failed: string[] = [];
        if (!opts.dryRun) {
          for (const i of stale) {
            const path = t.delete.slice(7).replace('{id}', encodeURIComponent(String(i[t.idField]))).replace(/^\//, '');
            const d = await ctx.request.delete(path, { failOnStatusCode: false });
            if (d.ok()) removed++; else failed.push(`${i[t.idField]}: ${d.status()}`);
          }
        }
        checks.push({
          id: `sweep:${t.list}`,
          status: failed.length ? 'warn' : 'ok',
          message: opts.dryRun ? `${stale.length} leftover(s) older than ${hours}h would be removed` : `${removed} of ${stale.length} leftover(s) removed${failed.length ? `; failed: ${failed.slice(0, 5).join(', ')}` : ''}`,
        });
      } finally {
        await ctx.close();
      }
    }
  } finally {
    await browser.close();
  }
  return { primitive: opts.dryRun ? 'data sweep (dry run)' : 'data sweep', status: worst(checks.map((c) => c.status)), checks, ...(guard ? { warnings: [guard] } : {}) };
}

interface SeedStep { method: string; path: string; body?: unknown; role?: string; expect?: number[] }

// Seeds and resets are JSON or YAML lists of API calls in data/seeds/ (reset is data/seeds/reset.*).
export async function seed(root: string, app: string, name: string): Promise<PrimitiveResult> {
  loadDotEnv(root);
  const cfg = await loadAppConfig(root, app);
  const { env, guard } = await context(root, cfg);
  if (guard) return { primitive: 'data seed', status: 'fail', errors: [guard] };
  const appDir = join(root, 'apps', app);
  const dir = join(appDir, 'data', 'seeds');
  const file = ['.json', '.yaml', '.yml'].map((e) => join(dir, `${name}${e}`)).find(existsSync);
  if (!file) return { primitive: 'data seed', status: 'fail', errors: [`no data/seeds/${name}.json or .yaml`] };
  const steps = YAML.parse(readFileSync(file, 'utf8')) as SeedStep[];
  await ensureSessions(root, cfg, appDir);
  const browser = await playwrightLib(root).chromium.launch();
  const checks: Check[] = [];
  try {
    const contexts = new Map<string, Awaited<ReturnType<typeof browser.newContext>>>();
    for (const [i, s] of steps.entries()) {
      const key = s.role ?? '#anon';
      let ctx = contexts.get(key);
      if (!ctx) {
        const state = s.role ? join(appDir, 'auth', `${s.role}.json`) : undefined;
        ctx = await browser.newContext({ baseURL: env.baseUrl, ...(state && existsSync(state) ? { storageState: state } : {}) });
        contexts.set(key, ctx);
      }
      const res = await ctx.request.fetch(s.path.replace(/^\//, ''), { method: s.method, ...(s.body !== undefined ? { data: s.body } : {}), failOnStatusCode: false });
      const ok = s.expect ? s.expect.includes(res.status()) : res.ok();
      checks.push({ id: `seed:${i + 1}`, status: ok ? 'ok' : 'fail', message: `${s.method} ${s.path} -> ${res.status()}` });
      if (!ok) break;
    }
    for (const c of contexts.values()) await c.close();
  } finally {
    await browser.close();
  }
  return { primitive: 'data seed', status: worst(checks.map((c) => c.status)), checks };
}

// Catalog (FR-DATA-06): datasets, owners and expiry from data/catalog.yaml, and the tests that use each.
export async function catalog(root: string, app: string): Promise<PrimitiveResult> {
  const appDir = join(root, 'apps', app);
  const dataDir = join(appDir, 'data');
  const meta = existsSync(join(dataDir, 'catalog.yaml')) ? (YAML.parse(readFileSync(join(dataDir, 'catalog.yaml'), 'utf8')) as Record<string, { owner?: string; expires?: string; description?: string }>) ?? {} : {};
  const files: string[] = [];
  const walk = (d: string) => { if (!existsSync(d)) return; for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else if (!e.name.startsWith('.') && e.name !== 'catalog.yaml') files.push(p); } };
  walk(dataDir);
  const tests: { file: string; text: string }[] = [];
  const walkTests = (d: string) => { if (!existsSync(d)) return; for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walkTests(p); else if (/\.(ts|feature)$/.test(e.name)) tests.push({ file: relative(appDir, p).replace(/\\/g, '/'), text: readFileSync(p, 'utf8') }); } };
  walkTests(join(appDir, 'tests'));
  const today = new Date().toISOString().slice(0, 10);
  const rows = files.sort().map((f) => {
    const rel = relative(dataDir, f).replace(/\\/g, '/');
    const base = rel.split('/').pop()!.replace(/\.[^.]+$/, '');
    const m = meta[rel] ?? {};
    return { dataset: rel, kind: rel.split('/')[0], owner: m.owner ?? '', expires: m.expires ?? '', expired: !!m.expires && m.expires < today, usedBy: tests.filter((t) => t.text.includes(base)).map((t) => t.file) };
  });
  writeIfChanged(join(dataDir, 'CATALOG.md'), [
    '# Test data catalog', '', 'Generated by `qeh data catalog`; owners and expiry come from `data/catalog.yaml`.', '',
    '| Dataset | Kind | Owner | Expires | Used by |', '| --- | --- | --- | --- | --- |',
    ...rows.map((r) => `| \`${r.dataset}\` | ${r.kind} | ${r.owner || '-'} | ${r.expires ? `${r.expires}${r.expired ? ' (expired)' : ''}` : '-'} | ${r.usedBy.length ? r.usedBy.map((u) => `\`${u}\``).join('<br>') : 'unused'} |`), '',
  ].join('\n'));
  const checks: Check[] = rows.map((r) => ({ id: r.dataset, status: r.expired ? 'warn' : r.owner ? 'ok' : 'warn', message: `${r.usedBy.length} test file(s)${r.owner ? `, owner ${r.owner}` : ', no owner'}${r.expired ? ', expired' : ''}` }));
  return { primitive: 'data catalog', status: checks.length ? worst(checks.map((c) => c.status)) : 'ok', data: rows, checks: checks.length ? checks : [{ id: 'catalog', status: 'ok', message: 'no datasets yet' }], artifacts: [`apps/${app}/data/CATALOG.md`] };
}
