import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { loadAppConfig } from '../config/load.ts';
import { readJson } from '../core/fsutil.ts';
import type { PrimitiveResult } from '../core/result.ts';

// Results across runs (FR-RES-02, FR-RES-03): list the history, enforce retention, and diff two runs.

const RUN = /^\d{8}T\d{6}Z-[0-9a-f]{4}$/;

interface Outcome { status: string; ms: number }
interface JsonSuite { specs?: { title: string; file: string; tests: { projectName: string; status: string; results: { duration?: number }[] }[] }[]; suites?: JsonSuite[] }

function outcomes(file: string): Map<string, Outcome> {
  const out = new Map<string, Outcome>();
  const walk = (suites: JsonSuite[] = []) => {
    for (const s of suites) {
      for (const sp of s.specs ?? []) for (const t of sp.tests) out.set(`${t.projectName} › ${sp.file} › ${sp.title}`, { status: t.status, ms: t.results.reduce((n, r) => n + (r.duration ?? 0), 0) });
      walk(s.suites);
    }
  };
  walk(readJson<{ suites: JsonSuite[] }>(file)?.suites);
  return out;
}

async function envDirOf(root: string, app: string) {
  const cfg = await loadAppConfig(root, app);
  return { cfg, envDir: join(root, 'apps', app, 'results', cfg.defaultEnvironment) };
}

export async function listResults(root: string, app: string, limit = 20): Promise<PrimitiveResult> {
  const histDir = join(root, 'apps', app, 'results', 'history');
  const entries = (existsSync(histDir) ? readdirSync(histDir).filter((f) => RUN.test(f.replace(/\.json$/, ''))).sort().reverse() : []).slice(0, limit);
  const rows = entries.map((f) => {
    const h = readJson<{ runId: string; kind?: string; verdict?: string; policyVerdict?: string; stats?: { passed: number; failed: number; flaky: number } }>(join(histDir, f))!;
    return { runId: h.runId, kind: h.kind ?? 'run', verdict: h.policyVerdict ?? h.verdict ?? '?', ...(h.stats ? { passed: h.stats.passed, failed: h.stats.failed, flaky: h.stats.flaky } : {}) };
  });
  return { primitive: 'results list', status: 'ok', data: rows, checks: rows.map((r) => ({ id: r.runId, status: r.verdict === 'fail' ? 'fail' : r.verdict === 'warn' ? 'warn' : 'ok', message: `${r.kind}${'passed' in r ? `: ${r.passed} passed, ${r.failed} failed, ${r.flaky} flaky` : ''}` })) };
}

// Raw artifacts of old runs are removed; the committed history index is kept (FR-RES-02, FR-RES-03).
export async function pruneResults(root: string, app: string, keep?: number): Promise<PrimitiveResult> {
  const { cfg, envDir } = await envDirOf(root, app);
  const n = keep ?? cfg.results.keepRuns;
  const runs = existsSync(envDir) ? readdirSync(envDir).filter((d) => RUN.test(d)).sort() : [];
  const removed = runs.slice(0, Math.max(0, runs.length - n));
  for (const r of removed) rmSync(join(envDir, r), { recursive: true, force: true });
  return { primitive: 'results prune', status: 'ok', data: { kept: runs.length - removed.length, removed }, checks: [{ id: 'retention', status: 'ok', message: `kept the last ${Math.min(n, runs.length)} run(s), removed ${removed.length}` }] };
}

export async function diffResults(root: string, app: string, a?: string, b?: string): Promise<PrimitiveResult> {
  const { envDir } = await envDirOf(root, app);
  const runs = existsSync(envDir) ? readdirSync(envDir).filter((d) => RUN.test(d) && existsSync(join(envDir, d, 'functional', 'results.json'))).sort() : [];
  const base = a ?? runs.at(-2);
  const head = b ?? runs.at(-1);
  if (!base || !head) return { primitive: 'results diff', status: 'fail', errors: ['need two functional runs with results'] };
  const before = outcomes(join(envDir, base, 'functional', 'results.json'));
  const after = outcomes(join(envDir, head, 'functional', 'results.json'));
  const bad = (s?: string) => s === 'unexpected';
  const diff = {
    base, head,
    newlyFailing: [...after].filter(([k, o]) => bad(o.status) && !bad(before.get(k)?.status)).map(([k]) => k),
    fixed: [...after].filter(([k, o]) => !bad(o.status) && bad(before.get(k)?.status)).map(([k]) => k),
    newlyFlaky: [...after].filter(([k, o]) => o.status === 'flaky' && before.get(k)?.status !== 'flaky').map(([k]) => k),
    added: [...after.keys()].filter((k) => !before.has(k)),
    removed: [...before.keys()].filter((k) => !after.has(k)),
    slower: [...after].filter(([k, o]) => { const p = before.get(k); return p && p.ms > 500 && o.ms > p.ms * 1.5; }).map(([k, o]) => `${k} (${Math.round(before.get(k)!.ms)} -> ${Math.round(o.ms)} ms)`),
  };
  const checks = [
    { id: 'newly-failing', status: (diff.newlyFailing.length ? 'fail' : 'ok') as 'fail' | 'ok', message: `${diff.newlyFailing.length} newly failing${diff.newlyFailing.length ? `: ${diff.newlyFailing.slice(0, 5).join('; ')}` : ''}` },
    { id: 'fixed', status: 'ok' as const, message: `${diff.fixed.length} fixed` },
    { id: 'flaky', status: (diff.newlyFlaky.length ? 'warn' : 'ok') as 'warn' | 'ok', message: `${diff.newlyFlaky.length} newly flaky` },
    { id: 'tests', status: 'ok' as const, message: `${diff.added.length} added, ${diff.removed.length} removed, ${diff.slower.length} at least 50% slower` },
  ];
  return { primitive: 'results diff', status: diff.newlyFailing.length ? 'fail' : diff.newlyFlaky.length ? 'warn' : 'ok', data: diff, checks };
}
