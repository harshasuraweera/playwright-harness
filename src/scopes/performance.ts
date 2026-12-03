import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { json, readJson, writeIfChanged } from '../core/fsutil.ts';
import { playwrightLib } from '../discover/discover.ts';
import { type Finding, median, type ScopeContext, type ScopeResult, verdictFrom } from './common.ts';

// Client-side performance (FR-PERF-01..04): Lighthouse on Chromium launched by the harness, mobile and
// desktop, N runs per page judged on the median against budgets with a tolerance band.

const METRICS: Record<string, { audit?: string; category?: string; unit: string; higherIsBetter?: boolean; scale?: number }> = {
  lcp: { audit: 'largest-contentful-paint', unit: 'ms' },
  fcp: { audit: 'first-contentful-paint', unit: 'ms' },
  cls: { audit: 'cumulative-layout-shift', unit: '' },
  tbt: { audit: 'total-blocking-time', unit: 'ms' },
  ttfb: { audit: 'server-response-time', unit: 'ms' },
  transferKb: { audit: 'total-byte-weight', unit: 'KB', scale: 1 / 1024 },
  performance: { category: 'performance', unit: '/100', higherIsBetter: true },
  accessibility: { category: 'accessibility', unit: '/100', higherIsBetter: true },
  'best-practices': { category: 'best-practices', unit: '/100', higherIsBetter: true },
  seo: { category: 'seo', unit: '/100', higherIsBetter: true },
};

const freePort = () => new Promise<number>((resolve) => {
  const s = createServer();
  s.listen(0, () => { const p = (s.address() as { port: number }).port; s.close(() => resolve(p)); });
});

type Lhr = { audits: Record<string, { numericValue?: number }>; categories: Record<string, { score: number | null }>; runtimeError?: { message: string } };

function value(lhr: Lhr, m: string): number | undefined {
  const d = METRICS[m]!;
  if (d.category) { const s = lhr.categories[d.category]?.score; return s == null ? undefined : Math.round(s * 100); }
  const v = lhr.audits[d.audit!]?.numericValue;
  return v == null ? undefined : d.scale ? v * d.scale : v;
}

export async function performance(ctx: ScopeContext): Promise<ScopeResult> {
  const s = ctx.cfg.scopes.performance;
  const req = createRequire(join(ctx.root, 'package.json'));
  let lighthouse: (url: string, flags: object, config?: object) => Promise<{ lhr: Lhr } | undefined>;
  let desktopConfig: object;
  try {
    const dir = dirname(req.resolve('lighthouse/package.json'));
    lighthouse = (await import(pathToFileURL(join(dir, 'core', 'index.js')).href)).default;
    desktopConfig = (await import(pathToFileURL(join(dir, 'core', 'config', 'desktop-config.js')).href)).default;
  } catch {
    return { scope: 'performance', verdict: 'fail', summary: 'lighthouse is not installed in the workspace; run "npm install"', findings: [] };
  }
  const budgets = Object.entries(s.budgets).filter(([m]) => METRICS[m]);
  const unknown = Object.keys(s.budgets).filter((m) => !METRICS[m]);
  const categories = [...new Set(['performance', ...budgets.map(([m]) => METRICS[m]!.category).filter(Boolean) as string[]])];
  const findings: Finding[] = [];
  const results: Record<string, Record<string, Record<string, number>>> = {};
  const lib = playwrightLib(ctx.root);

  for (const target of ctx.pages) {
    const url = new URL(target.path, ctx.env.baseUrl).href;
    for (const profile of s.profiles) {
      const port = await freePort();
      const profileDir = mkdtempSync(join(tmpdir(), 'qeh-lh-'));
      // A persistent context is Chrome's default profile, so Lighthouse's new tab sees the role's cookies.
      const browser = await lib.chromium.launchPersistentContext(profileDir, { headless: true, args: [`--remote-debugging-port=${port}`] });
      try {
        if (target.role) {
          const state = JSON.parse(readFileSync(join(ctx.appDir, 'auth', `${target.role}.json`), 'utf8'));
          await browser.addCookies(state.cookies);
        }
        const runs: Record<string, number[]> = {};
        for (let i = 0; i < s.runs; i++) {
          const flags = { port, output: 'json', logLevel: 'error', onlyCategories: categories, disableStorageReset: true };
          const out = await lighthouse(url, flags, profile === 'desktop' ? desktopConfig : undefined);
          if (!out || out.lhr.runtimeError) throw new Error(out?.lhr.runtimeError?.message ?? 'Lighthouse returned no result');
          for (const m of new Set([...budgets.map(([k]) => k), 'lcp', 'cls', 'tbt', 'ttfb', 'transferKb', 'performance'])) {
            const v = value(out.lhr, m);
            if (v !== undefined) (runs[m] ??= []).push(v);
          }
        }
        const medians = Object.fromEntries(Object.entries(runs).map(([m, xs]) => [m, Math.round(median(xs) * 1000) / 1000]));
        ((results[target.path] ??= {})[profile] = medians);
        // Median against budget; within the tolerance band is a warning, beyond it a breach (FR-PERF-03).
        for (const [m, budget] of budgets) {
          const v = medians[m];
          if (v === undefined) continue;
          const d = METRICS[m]!;
          const tol = budget * (s.tolerancePct / 100);
          const over = d.higherIsBetter ? budget - v : v - budget;
          if (over <= 0) continue;
          const breach = over > tol;
          findings.push({
            id: `perf:${m}:${target.path}:${profile}`,
            severity: breach ? 'high' : 'low',
            title: `${m} ${breach ? 'exceeds' : 'is within tolerance of'} its budget`,
            page: target.path,
            detail: `${profile}: median ${v}${d.unit} over ${s.runs} run(s), budget ${budget}${d.unit} (tolerance ${s.tolerancePct}%)`,
            evidence: { runs: runs[m], median: v, budget, profile },
          });
        }
      } catch (e) {
        findings.push({ id: `perf:error:${target.path}:${profile}`, severity: 'medium', title: 'Lighthouse could not measure the page', page: target.path, detail: (e as Error).message.split('\n')[0] });
      } finally {
        await browser.close();
        rmSync(profileDir, { recursive: true, force: true });
      }
    }
  }
  writeIfChanged(join(ctx.scopeDir('performance'), 'metrics.json'), json(results));
  // History per page for trends against the last accepted baseline (FR-PERF-04).
  const histFile = join(ctx.appDir, 'results', 'history', 'performance.json');
  const history = readJson<{ runId: string; results: typeof results }[]>(histFile) ?? [];
  writeIfChanged(histFile, json([...history, { runId: ctx.runId, results }].slice(-ctx.cfg.results.keepRuns)));
  const previous = history.at(-1)?.results;
  const notes = [
    ...(unknown.length ? [`Unknown budget keys ignored: ${unknown.join(', ')}`] : []),
    'Scores are medians of repeated runs; judge trends, not single points.',
  ];
  if (previous) {
    const regressions: string[] = [];
    for (const [page, profiles] of Object.entries(results)) for (const [p, ms] of Object.entries(profiles)) {
      const before = previous[page]?.[p]?.lcp;
      if (before && ms.lcp && ms.lcp > before * 1.2) regressions.push(`${page} ${p}: LCP ${before} -> ${ms.lcp} ms`);
    }
    if (regressions.length) notes.unshift(`LCP regressed more than 20% since the previous run: ${regressions.join('; ')}`);
  }
  return {
    scope: 'performance',
    verdict: verdictFrom(findings, 'medium'),
    summary: `${ctx.pages.length} page(s) x ${s.profiles.join(' and ')}, ${s.runs} Lighthouse run(s) each; budgets: ${budgets.map(([m, b]) => `${m} ${b}${METRICS[m]!.unit}`).join(', ')}.`,
    metrics: results,
    findings,
    notes,
  };
}
