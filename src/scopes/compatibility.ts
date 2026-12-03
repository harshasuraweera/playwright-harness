import { join } from 'node:path';
import { readJson } from '../core/fsutil.ts';
import { playwrightLib } from '../discover/discover.ts';
import { playwrightRun } from '../commands/run.ts';
import { type Finding, type ScopeContext, type ScopeResult, sessionFile, verdictFrom } from './common.ts';

// Compatibility and mobile (FR-CMP-01..04): the functional suite on every configured browser and device,
// with browser-specific failures reported apart from common ones, plus a responsive breakpoint sweep.

interface JsonSpec { title: string; file: string; tests: { projectName: string; status: string; results: { status: string; error?: { message?: string } }[] }[] }
interface JsonSuite { title: string; specs?: JsonSpec[]; suites?: JsonSuite[] }

function specs(suites: JsonSuite[] = [], out: JsonSpec[] = []): JsonSpec[] {
  for (const s of suites) { out.push(...(s.specs ?? [])); specs(s.suites, out); }
  return out;
}

export async function compatibility(ctx: ScopeContext, grep?: string): Promise<ScopeResult> {
  const s = ctx.cfg.scopes.compatibility;
  const dir = ctx.scopeDir('compatibility');
  const findings: Finding[] = [];
  const notes: string[] = [];
  const run = await playwrightRun(ctx.root, ctx.cfg, ctx.appDir, dir, ['--retries=0', ...(grep ? ['--grep', grep] : ['--grep-invert', '@api'])], { QEH_ALL_BROWSERS: '1' });
  if (run.error) notes.push(run.error);
  const report = readJson<{ suites: JsonSuite[] }>(join(dir, 'results.json'));
  const projects = new Set<string>();
  let total = 0;
  for (const spec of specs(report?.suites)) {
    total++;
    const byProject = new Map<string, boolean>();
    for (const t of spec.tests) {
      projects.add(t.projectName.replace(/-bdd$/, ''));
      const ok = t.status === 'expected' || t.status === 'flaky' || t.status === 'skipped';
      byProject.set(t.projectName, (byProject.get(t.projectName) ?? true) && ok);
    }
    const failed = [...byProject].filter(([, ok]) => !ok).map(([p]) => p).sort();
    if (!failed.length) continue;
    const error = spec.tests.find((t) => failed.includes(t.projectName))?.results.at(-1)?.error?.message?.split('\n')[0] ?? '';
    const everywhere = failed.length === byProject.size;
    findings.push({
      id: `compat:${everywhere ? 'all' : failed.join('+')}:${spec.file}:${spec.title}`,
      severity: everywhere ? 'medium' : 'high',
      title: everywhere ? `Fails on every browser: ${spec.title}` : `Fails only on ${failed.join(', ')}: ${spec.title}`,
      detail: error.replace(/\u001b\[[0-9;]*m/g, '').slice(0, 300),
      evidence: { file: spec.file, failed, passed: [...byProject].filter(([, ok]) => ok).map(([p]) => p) },
    });
  }
  if (findings.some((f) => f.title.startsWith('Fails on every'))) notes.push('Failures common to all browsers belong to the functional scope; only browser-specific ones are compatibility defects.');

  // Responsive sweep (FR-CMP-03): no horizontal overflow at any configured breakpoint.
  const browser = await playwrightLib(ctx.root).chromium.launch();
  try {
    for (const target of ctx.pages) {
      for (const width of s.breakpoints) {
        const context = await browser.newContext({ baseURL: ctx.env.baseUrl, viewport: { width, height: 900 }, storageState: sessionFile(ctx, target.role) });
        try {
          const page = await context.newPage();
          await page.goto(target.path, { waitUntil: 'networkidle' });
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
          if (overflow > 1) findings.push({ id: `compat:overflow:${target.path}:${width}`, severity: 'medium', title: `Horizontal overflow at ${width}px`, page: target.path, detail: `${overflow}px wider than the viewport` });
        } finally {
          await context.close();
        }
      }
    }
  } finally {
    await browser.close();
  }
  return {
    scope: 'compatibility',
    verdict: findings.some((f) => f.severity === 'high') ? 'fail' : verdictFrom(findings, 'high', 'low'),
    summary: `${total} test(s) on ${[...projects].sort().join(', ') || 'no projects'}; breakpoints ${s.breakpoints.join(', ')}px on ${ctx.pages.length} page(s).`,
    metrics: { tests: total, projects: [...projects].sort(), browserSpecific: findings.filter((f) => f.severity === 'high').length },
    findings,
    notes,
  };
}
