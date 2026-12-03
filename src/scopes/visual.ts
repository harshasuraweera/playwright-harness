import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import { slug } from '../cases/schema.ts';
import { playwrightLib } from '../discover/discover.ts';
import { type Finding, type ScopeContext, type ScopeResult, sessionFile, verdictFrom } from './common.ts';

// Visual comparison (FR-VIS-01, 02): screenshots against reviewed baselines in apps/<app>/baselines/,
// with masks for dynamic regions. Baselines change only on an explicit --update-baselines, reviewed in a PR.
// Produce baselines inside the pinned CI container so fonts and rendering match.

export async function visual(ctx: ScopeContext, updateBaselines = false): Promise<ScopeResult> {
  const s = ctx.cfg.scopes.visual;
  const dir = ctx.scopeDir('visual');
  const baseDir = join(ctx.appDir, 'baselines');
  mkdirSync(dir, { recursive: true });
  mkdirSync(baseDir, { recursive: true });
  const findings: Finding[] = [];
  const written: string[] = [];
  const browser = await playwrightLib(ctx.root).chromium.launch();
  try {
    for (const target of ctx.pages) {
      const context = await browser.newContext({ baseURL: ctx.env.baseUrl, viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, reducedMotion: 'reduce', storageState: sessionFile(ctx, target.role) });
      try {
        const page = await context.newPage();
        await page.goto(target.path, { waitUntil: 'networkidle' });
        await page.evaluate(() => document.fonts?.ready);
        const shot = await page.screenshot({ fullPage: true, animations: 'disabled', caret: 'hide', mask: s.mask.map((m) => page.locator(m)) });
        const name = `${slug(target.path === '/' ? 'home' : target.path, 60)}${target.role ? `.${target.role}` : ''}.chromium.png`;
        const baseline = join(baseDir, name);
        if (updateBaselines) {
          writeFileSync(baseline, shot);
          written.push(`apps/${ctx.app}/baselines/${name}`);
          continue;
        }
        if (!existsSync(baseline)) {
          writeFileSync(join(dir, name), shot);
          findings.push({ id: `visual:no-baseline:${name}`, severity: 'low', title: 'No baseline yet', page: target.path, detail: `run with --update-baselines and review the new image in a pull request` });
          continue;
        }
        const a = PNG.sync.read(readFileSync(baseline));
        const b = PNG.sync.read(shot);
        if (a.width !== b.width || a.height !== b.height) {
          writeFileSync(join(dir, name), shot);
          findings.push({ id: `visual:size:${name}`, severity: 'high', title: 'Page size changed', page: target.path, detail: `${a.width}x${a.height} -> ${b.width}x${b.height}` });
          continue;
        }
        const diff = new PNG({ width: a.width, height: a.height });
        const pixels = pixelmatch(a.data, b.data, diff.data, a.width, a.height, { threshold: 0.1 });
        const ratio = pixels / (a.width * a.height);
        if (ratio > s.maxDiffPixelRatio) {
          writeFileSync(join(dir, name), shot);
          writeFileSync(join(dir, name.replace(/\.png$/, '.diff.png')), PNG.sync.write(diff));
          findings.push({ id: `visual:diff:${name}`, severity: 'high', title: 'Screenshot differs from the baseline', page: target.path, detail: `${(ratio * 100).toFixed(2)}% of pixels differ (limit ${(s.maxDiffPixelRatio * 100).toFixed(2)}%)` });
        }
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
  return {
    scope: 'visual',
    verdict: verdictFrom(findings, 'high'),
    summary: updateBaselines ? `${written.length} baseline(s) written; review them in a pull request before merging.` : `${ctx.pages.length} page(s) compared with baselines (limit ${(s.maxDiffPixelRatio * 100).toFixed(2)}% differing pixels).`,
    findings,
    artifacts: written,
  };
}
