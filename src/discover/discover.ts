import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { BrowserContext, BrowserType } from 'playwright-core';
import YAML from 'yaml';
import { slug } from '../cases/schema.ts';
import { guardTarget } from '../commands/guard.ts';
import { newRunId } from '../commands/run.ts';
import { loadAppConfig } from '../config/load.ts';
import type { AppConfig } from '../config/schema.ts';
import { json, readJson, writeIfChanged } from '../core/fsutil.ts';
import type { PrimitiveResult } from '../core/result.ts';
import { loadDotEnv } from '../core/secrets.ts';
import { credentialsFor, interactiveSignIn, loginEntry, roleSecretNeeds, signIn } from './auth.ts';
import { blocked } from '../core/needs.ts';
import { progress } from '../core/progress.ts';
import { crawl, type CrawlResult, pathTemplate, stopFile } from './crawl.ts';
import { type Access, type AppModel, buildInventory, buildModel, type Hypothesis, inferOpenApi, inferRules, riskMap } from './infer.ts';

export interface DiscoverOptions {
  app: string;
  env?: string;
  roles?: string[];
  maxPages?: number;
  depth?: number;
  minutes?: number;
  interactive?: boolean;
  headed?: boolean;
}

export interface Rule extends Omit<Hypothesis, 'key'> {
  id: string;
  key: string;
  status: 'proposed' | 'approved' | 'rejected' | 'defect-suspected';
  decidedBy?: string;
  decidedAt?: string; // when the decision was recorded (NFR-OBS-01)
  stale?: boolean;
}

export function playwrightLib(root: string): { chromium: BrowserType; firefox: BrowserType; webkit: BrowserType } {
  return createRequire(join(root, 'package.json'))('playwright');
}

export const rulesDir = (root: string, app: string) => join(root, 'apps', app, 'model', 'rules');

export function loadRules(root: string, app: string): Rule[] {
  const dir = rulesDir(root, app);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => /^BR-\d+\.yaml$/.test(f)).sort().map((f) => YAML.parse(readFileSync(join(dir, f), 'utf8')) as Rule);
}

export function writeRule(root: string, app: string, r: Rule): boolean {
  const ordered = { id: r.id, status: r.status, ...(r.decidedBy ? { decidedBy: r.decidedBy } : {}), ...(r.decidedAt ? { decidedAt: r.decidedAt } : {}), ...(r.stale ? { stale: true } : {}), statement: r.statement, kind: r.kind, page: r.page, roles: r.roles, confidence: r.confidence, evidence: r.evidence, ...(r.probe ? { probe: r.probe } : {}), key: r.key };
  return writeIfChanged(join(rulesDir(root, app), `${r.id}.yaml`), YAML.stringify(ordered, { lineWidth: 0 }));
}

// New hypotheses get the next free ID; known ones keep ID and human decisions (FR-DIS-08, FR-DIS-12).
export function mergeRules(existing: Rule[], hypotheses: Hypothesis[]): { rules: Rule[]; added: string[]; stale: string[] } {
  const byKey = new Map(existing.map((r) => [r.key, r]));
  let next = existing.reduce((n, r) => Math.max(n, Number(r.id.slice(3))), 0) + 1;
  const seen = new Set<string>();
  const added: string[] = [];
  const rules: Rule[] = [];
  for (const h of hypotheses) {
    seen.add(h.key);
    const prev = byKey.get(h.key);
    if (prev) {
      const { stale: _s, ...rest } = prev;
      rules.push({ ...rest, ...h, id: prev.id, status: prev.status, ...(prev.decidedBy ? { decidedBy: prev.decidedBy } : {}), ...(prev.decidedAt ? { decidedAt: prev.decidedAt } : {}), statement: prev.status === 'proposed' ? h.statement : prev.statement });
    } else {
      const id = `BR-${String(next++).padStart(4, '0')}`;
      rules.push({ ...h, id, status: 'proposed' });
      added.push(id);
    }
  }
  const stale: string[] = [];
  for (const r of existing) if (!seen.has(r.key)) { rules.push({ ...r, stale: true }); stale.push(r.id); }
  return { rules: rules.sort((a, b) => a.id.localeCompare(b.id)), added, stale };
}

export function rulesMarkdown(rules: Rule[]): string {
  const lines = ['# Business-rule hypotheses', '', 'Inferred from observed behaviour by `qeh discover`. A defect and a rule look identical from outside, so none of these is a requirement until a person approves it: `npx qeh rules set <id> --status approved --by human:<name>` (or rejected, defect-suspected). Only approved rules produce requirement tests.', ''];
  for (const status of ['proposed', 'approved', 'defect-suspected', 'rejected'] as const) {
    const list = rules.filter((r) => r.status === status);
    if (!list.length) continue;
    lines.push(`## ${status[0]!.toUpperCase()}${status.slice(1)} (${list.length})`, '', '| ID | Confidence | Page | Statement | Evidence |', '| --- | --- | --- | --- | --- |');
    for (const r of list) lines.push(`| ${r.id}${r.stale ? ' (stale)' : ''} | ${r.confidence} | \`${r.page}\` | ${r.statement.replace(/\|/g, '\\|')} | ${r.evidence.map((e) => e.detail ?? e.kind).join('; ').replace(/\|/g, '\\|')} |`);
    lines.push('');
  }
  return lines.join('\n');
}

function classify(status: number, finalPath: string, loginPath: string, requested: string): Access {
  if (finalPath === loginPath && requested !== loginPath) return 'login';
  if (status === 401) return 'login';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not-found';
  if (status >= 400 || status === 0) return 'error';
  return 'ok';
}

export async function discover(root: string, opts: DiscoverOptions): Promise<PrimitiveResult> {
  loadDotEnv(root);
  const cfg: AppConfig = await loadAppConfig(root, opts.app, { env: opts.env });
  const envName = cfg.defaultEnvironment;
  const env = cfg.environments[envName]!;
  const d = cfg.discovery;
  // Production guard (FR-DIS-14): opt-in only, and read-only (no form submits are ever made here).
  if (env.class === 'production' && !d.allowProduction) {
    return { primitive: 'discover', status: 'fail', errors: [`${envName} is a production-class environment; set discovery.allowProduction: true to allow read-only discovery`] };
  }
  const g = guardTarget(cfg, envName, env.baseUrl, 'discover');
  if (g.status === 'fail') return { ...g, primitive: 'discover' };

  const appDir = join(root, 'apps', opts.app);
  const roleNames = opts.roles ?? (d.roles.length ? d.roles : Object.keys(cfg.roles));
  for (const r of roleNames) if (!cfg.roles[r]) return { primitive: 'discover', status: 'fail', errors: [`role "${r}" is not defined in app.config.ts`] };
  if (!opts.interactive) {
    const missing = blocked('discover', roleSecretNeeds(cfg.roles, roleNames));
    if (missing) return missing;
  }
  const loginUrl = loginEntry(cfg, env.baseUrl);
  // Without a configured login URL, a redirect to "the login page" is recognised by what the page shows.
  const loginPath = d.loginUrl ? new URL(loginUrl).pathname : '';
  const lib = playwrightLib(root);
  const warnings: string[] = [];
  rmSync(stopFile(root), { force: true });

  if (opts.interactive) {
    for (const r of roleNames) {
      process.stderr.write(`Interactive sign-in for role "${r}"\n`);
      await interactiveSignIn(lib.chromium, loginUrl, join(appDir, 'auth', `${r}.json`));
    }
  }

  progress(`discovering ${opts.app} at ${env.baseUrl} (${envName}) as ${roleNames.length ? roleNames.join(', ') : 'anonymous only'}`);
  const browser = await lib.chromium.launch({ headless: !opts.headed });
  const contexts = new Map<string, BrowserContext>();
  const results: CrawlResult[] = [];
  const started = Date.now();
  try {
    contexts.set('anonymous', await browser.newContext());
    for (const r of roleNames) {
      progress(`signing in as ${r} at ${loginUrl}`);
      try {
        contexts.set(r, await signIn(browser, loginUrl, credentialsFor(cfg.roles[r]!, r), join(appDir, 'auth', `${r}.json`), cfg.auth.sessionHours));
      } catch (e) {
        warnings.push(`role ${r}: sign-in failed (${(e as Error).message}); role skipped so its permissions are not recorded as anonymous. Fix the credentials or run \`npx qeh auth login --app ${opts.app} --role ${r}\``);
      }
    }
    for (const [role, ctx] of contexts) {
      progress(`crawling as ${role} (budget ${opts.maxPages ?? d.maxPages} pages, ${opts.minutes ?? d.minutes} min; Ctrl+C or "npx qeh stop" to end early)`);
      const res = await crawl(ctx, {
        role, env, startPaths: d.startPaths, maxPages: opts.maxPages ?? d.maxPages, depth: opts.depth ?? d.depth, minutes: opts.minutes ?? d.minutes,
        exclude: d.exclude.map((x) => new RegExp(x)), stopFile: stopFile(root),
      });
      results.push(res);
      warnings.push(...res.warnings);
      progress(`${role}: ${res.pages.length} page(s), ${res.api.length} API call(s)`);
      if (res.stopped) { warnings.push(`${role}: stopped: ${res.stopped}`); break; }
    }

    // Permission matrix (FR-DIS-11): every discovered route, opened directly as every role.
    const samples = new Map<string, string>();
    for (const p of results.flatMap((r) => r.pages)) if (!samples.has(p.path)) samples.set(p.path, new URL(p.url).pathname);
    const access: AppModel['access'] = {};
    progress(`checking access to ${samples.size} route(s) as ${contexts.size} role(s)`);
    let checked = 0;
    for (const [path, sample] of [...samples].sort()) {
      if (existsSync(stopFile(root))) break;
      if (++checked % 10 === 0) progress(`access matrix: ${checked}/${samples.size}`);
      access[path] = {};
      for (const [role, ctx] of contexts) {
        const page = await ctx.newPage();
        try {
          const res = await page.goto(new URL(sample, env.baseUrl).href, { waitUntil: 'domcontentloaded', timeout: 30_000 });
          const final = new URL(page.url());
          // Sent to a sign-in form or an identity provider on another host: the route needs sign-in.
          const toLogin = final.host !== new URL(env.baseUrl).host || (final.pathname !== sample && (await page.locator('input[type="password"]:visible').count()) > 0);
          access[path]![role] = toLogin ? 'login' : classify(res?.status() ?? 0, final.pathname, loginPath, sample);
        } catch {
          access[path]![role] = 'error';
        } finally {
          await page.close();
        }
      }
    }

    // ---- Write the model and evidence (deterministic files; timings go to the git-ignored run log) ----
    const pages = results.flatMap((r) => r.pages);
    const api = results.flatMap((r) => r.api);
    const thirdParty = [...new Set(results.flatMap((r) => Object.keys(r.thirdParty)))];
    const snapRef = (path: string, role: string) => `evidence/snapshots/${slug(path === '/' ? 'home' : path, 60)}.${role}.yaml`;
    progress('building the app model, API inventory, rule hypotheses and risk map');
    for (const p of pages) if (p.status !== 302 && p.snapshot) writeIfChanged(join(appDir, snapRef(p.path, p.role)), p.snapshot.endsWith('\n') ? p.snapshot : `${p.snapshot}\n`);
    const allRoles = [...contexts.keys()];
    const model = buildModel(opts.app, envName, env.baseUrl, allRoles, pages, api, access, thirdParty, snapRef);
    const previous = readJson<AppModel>(join(appDir, 'model', 'app-model.json'));
    const inventory = buildInventory(api);
    writeIfChanged(join(appDir, 'model', 'app-model.json'), json(model));
    writeIfChanged(join(appDir, 'model', 'api-inventory.json'), json(inventory));
    writeIfChanged(join(appDir, 'model', 'inferred-openapi.yaml'), YAML.stringify(inferOpenApi(opts.app, env.baseUrl, inventory), { lineWidth: 0 }));

    const merged = mergeRules(loadRules(root, opts.app), inferRules(model, inventory));
    for (const r of merged.rules) writeRule(root, opts.app, r);
    writeIfChanged(join(appDir, 'model', 'business-rules.md'), rulesMarkdown(merged.rules));

    const risks = riskMap(model);
    writeIfChanged(join(appDir, 'model', 'risk-map.json'), json(risks));
    writeIfChanged(join(appDir, 'model', 'risk-map.md'), ['# Risk map', '', 'Ranked by business impact times likelihood of change; drives the coverage plan.', '', '| Rank | Page | Score | Impact | Why |', '| --- | --- | --- | --- | --- |', ...risks.map((r, i) => `| ${i + 1} | \`${r.path}\` | ${r.score} | ${r.impact.join(', ') || '-'} | ${r.reasons.join('; ') || '-'} |`), ''].join('\n'));
    writeIfChanged(join(appDir, 'model', 'permissions.md'), ['# Permission matrix', '', `| Page | ${allRoles.join(' | ')} |`, `| --- | ${allRoles.map(() => '---').join(' | ')} |`, ...Object.entries(model.access).map(([p, a]) => `| \`${p}\` | ${allRoles.map((r) => a[r] ?? '-').join(' | ')} |`), ''].join('\n'));

    const added = previous ? Object.keys(model.pages).filter((p) => !previous.pages[p]) : [];
    const removed = previous ? Object.keys(previous.pages).filter((p) => !model.pages[p]) : [];
    const summary = {
      runId: newRunId(), startedAt: new Date(started).toISOString(), seconds: Math.round((Date.now() - started) / 1000), env: envName,
      roles: allRoles, pages: pages.length, routes: Object.keys(model.pages).length, apiOperations: inventory.length, thirdParty,
      rules: { total: merged.rules.length, added: merged.added, stale: merged.stale }, modelDiff: { added, removed }, warnings,
    };
    writeIfChanged(join(appDir, 'results', 'discovery', `${summary.runId}.json`), json(summary));
    const pending = merged.rules.filter((r) => r.status === 'proposed').length;
    return {
      primitive: 'discover',
      status: warnings.length ? 'warn' : 'ok',
      data: summary,
      checks: [
        { id: 'crawl', status: 'ok', message: `${pages.length} page visits across ${allRoles.length} role(s): ${Object.keys(model.pages).length} routes, ${inventory.length} API operations, ${thirdParty.length} third-party host(s) observed only` },
        { id: 'rules', status: pending ? 'warn' : 'ok', message: `${merged.rules.length} rule hypotheses (${merged.added.length} new, ${merged.stale.length} stale); ${pending} waiting for approval in model/business-rules.md` },
        ...(previous ? [{ id: 'model-diff', status: (added.length || removed.length ? 'warn' : 'ok') as 'warn' | 'ok', message: `routes added: ${added.join(', ') || 'none'}; removed: ${removed.join(', ') || 'none'}` }] : []),
      ],
      warnings,
      artifacts: ['model/app-model.json', 'model/business-rules.md', 'model/risk-map.md', 'model/permissions.md', 'model/api-inventory.json', 'model/inferred-openapi.yaml'].map((f) => `apps/${opts.app}/${f}`),
    };
  } finally {
    await browser.close();
  }
}

export function setRuleStatus(root: string, app: string, ids: string[], status: Rule['status'], by: string): PrimitiveResult {
  if (!/^(human:.+|agent:qe-analyst)$/.test(by)) return { primitive: 'rules set', status: 'fail', errors: ['--by must be human:<name> (agents may only propose; the analyst may mark defect-suspected)'] };
  if (by.startsWith('agent:') && status === 'approved') return { primitive: 'rules set', status: 'fail', errors: ['agents cannot approve business rules; approval is a human decision'] };
  const rules = loadRules(root, app);
  const changed: string[] = [];
  for (const id of ids) {
    const r = rules.find((x) => x.id === id);
    if (!r) return { primitive: 'rules set', status: 'fail', errors: [`${id} not found`] };
    if (writeRule(root, app, { ...r, status, decidedBy: by, decidedAt: new Date().toISOString() })) changed.push(id);
  }
  writeIfChanged(join(root, 'apps', app, 'model', 'business-rules.md'), rulesMarkdown(loadRules(root, app)));
  return { primitive: 'rules set', status: 'ok', data: { changed } };
}

export { pathTemplate };
