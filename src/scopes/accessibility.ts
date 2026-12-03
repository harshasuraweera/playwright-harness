import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { Page } from 'playwright-core';
import { json, writeIfChanged } from '../core/fsutil.ts';
import { playwrightLib } from '../discover/discover.ts';
import { isDestructive } from '../discover/crawl.ts';
import { type Finding, type ScopeContext, type ScopeResult, sessionFile, verdictFrom } from './common.ts';

// Accessibility scope (FR-A11Y-01..05): axe-core at the configured WCAG level on every page and key state,
// keyboard checks, reflow, and a baseline of accepted violations with owner and expiry.

const TAGS: Record<string, string[]> = {
  wcag2a: ['wcag2a'],
  wcag2aa: ['wcag2a', 'wcag2aa'],
  wcag21aa: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
  wcag22aa: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
};
const IMPACT: Record<string, Finding['severity']> = { critical: 'high', serious: 'high', moderate: 'medium', minor: 'low' };

export interface BaselineEntry { id: string; owner: string; expires: string; reason: string }

export const MANUAL_REVIEW = [
  'Automated checks find roughly a third of WCAG issues. Review by hand:',
  'meaningful alternative text and captions (1.1.1, 1.2.x); reading order and meaning in context (1.3.2, 2.4.6);',
  'keyboard operation of every custom widget (2.1.1); focus order that follows meaning (2.4.3);',
  'error identification and suggestions in forms (3.3.1, 3.3.3); consistent navigation and identification (3.2.3, 3.2.4);',
  'content on hover or focus (1.4.13); timing and motion (2.2.x, 2.3.x); screen-reader announcements of dynamic changes (4.1.3).',
];

function loadBaseline(file: string): BaselineEntry[] {
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as BaselineEntry[]) : [];
}

async function keyboardChecks(page: Page, path: string): Promise<Finding[]> {
  const out: Finding[] = [];
  const seen: string[] = [];
  await page.locator('body').click({ position: { x: 1, y: 1 } }).catch(() => undefined);
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab');
    const info = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const visibleFocus = (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none' || s.textDecorationLine.includes('underline') && el.tagName === 'A';
      const name = (el.getAttribute('aria-label') || el.textContent || (el as HTMLInputElement).name || el.tagName).replace(/\s+/g, ' ').trim().slice(0, 60);
      return { key: `${el.tagName.toLowerCase()}:${name}`, visibleFocus, onScreen: r.width > 0 && r.height > 0 };
    });
    if (!info) break;
    if (seen.length > 3 && seen.slice(-3).every((k) => k === info.key)) {
      out.push({ id: `a11y:keyboard-trap:${path}:${info.key}`, severity: 'high', title: 'Keyboard focus is trapped', page: path, standard: 'WCAG 2.1.2', detail: `Tab stays on ${info.key}` });
      break;
    }
    if (seen.includes(info.key) && seen[0] === info.key) break; // wrapped around: full cycle seen
    seen.push(info.key);
    if (!info.visibleFocus) out.push({ id: `a11y:focus-visible:${path}:${info.key}`, severity: 'medium', title: 'Focused element has no visible focus indicator', page: path, standard: 'WCAG 2.4.7', detail: info.key });
    if (!info.onScreen) out.push({ id: `a11y:focus-offscreen:${path}:${info.key}`, severity: 'low', title: 'Focus moves to an element that is not visible', page: path, standard: 'WCAG 2.4.3', detail: info.key });
  }
  const navLinks = await page.locator('nav a').count();
  const first = seen[0] ?? '';
  if (navLinks >= 5 && !/skip/i.test(first)) out.push({ id: `a11y:skip-link:${path}`, severity: 'info', title: 'No skip link before a long navigation block', page: path, standard: 'WCAG 2.4.1 (landmarks can also satisfy it)' });
  return out;
}

async function dialogChecks(page: Page, path: string, run: (include?: string) => Promise<Finding[]>): Promise<Finding[]> {
  const out: Finding[] = [];
  const triggers = page.locator('button[aria-haspopup], [role="button"][aria-haspopup]');
  for (let i = 0; i < Math.min(await triggers.count(), 5); i++) {
    const t = triggers.nth(i); // positional by design: iterating every trigger once
    const name = ((await t.textContent()) ?? '').trim();
    if (isDestructive(name)) continue;
    await t.focus();
    await page.keyboard.press('Enter');
    const dialog = page.locator('dialog[open], [role="dialog"]:visible').first();
    if (!(await dialog.isVisible({ timeout: 1_000 }).catch(() => false))) continue;
    const focusInside = await dialog.evaluate((d) => d.contains(document.activeElement));
    if (!focusInside) out.push({ id: `a11y:dialog-focus:${path}:${name}`, severity: 'medium', title: 'Focus does not move into the dialog', page: path, standard: 'WCAG 2.4.3', detail: `dialog opened by "${name}"` });
    out.push(...(await run('dialog[open], [role="dialog"]')).map((f) => ({ ...f, id: `${f.id}#dialog:${name}`, detail: `${f.detail ?? ''} (in dialog "${name}")` })));
    await page.keyboard.press('Escape');
    const returned = await t.evaluate((el) => el === document.activeElement);
    if (!returned) out.push({ id: `a11y:dialog-return:${path}:${name}`, severity: 'medium', title: 'Focus does not return to the trigger when the dialog closes', page: path, standard: 'WCAG 2.4.3', detail: `trigger "${name}"` });
  }
  return out;
}

export async function accessibility(ctx: ScopeContext): Promise<ScopeResult> {
  const s = ctx.cfg.scopes.accessibility;
  const tags = TAGS[s.standard]!;
  const req = createRequire(join(ctx.root, 'package.json'));
  let AxeBuilder: new (o: { page: Page }) => { withTags(t: string[]): any; include(s: string): any; analyze(): Promise<{ violations: any[]; passes: any[]; incomplete: any[] }> };
  try {
    AxeBuilder = req('@axe-core/playwright').default ?? req('@axe-core/playwright').AxeBuilder;
  } catch {
    return { scope: 'accessibility', verdict: 'fail', summary: '@axe-core/playwright is not installed; run "npm install"', findings: [] };
  }
  const baselineFile = join(ctx.appDir, s.baseline);
  const baseline = loadBaseline(baselineFile);
  const today = new Date().toISOString().slice(0, 10);
  const browser = await playwrightLib(ctx.root).chromium.launch();
  const findings: Finding[] = [];
  let passes = 0;
  let incomplete = 0;
  try {
    for (const target of ctx.pages) {
      const context = await browser.newContext({ baseURL: ctx.env.baseUrl, storageState: sessionFile(ctx, target.role) });
      const page = await context.newPage();
      try {
        await page.goto(target.path, { waitUntil: 'networkidle' });
        const run = async (include?: string): Promise<Finding[]> => {
          let b = new AxeBuilder({ page }).withTags(tags);
          if (include) b = b.include(include);
          const r = await b.analyze();
          passes += r.passes.length;
          incomplete += r.incomplete.length;
          return r.violations.flatMap((v: any) => v.nodes.map((n: any) => ({
            id: `a11y:${v.id}:${target.path}:${(n.target as string[]).join(' ')}`,
            severity: IMPACT[v.impact] ?? 'medium',
            title: v.help,
            page: target.path,
            standard: (v.tags as string[]).filter((t) => /^wcag\d{3,4}$/.test(t)).map((t) => `WCAG ${t.slice(4).split('').join('.')}`).join(', ') || v.id,
            detail: `${n.failureSummary?.split('\n')[1]?.trim() ?? ''} [${(n.target as string[]).join(' ')}]`,
            evidence: { rule: v.id, helpUrl: v.helpUrl, html: String(n.html).slice(0, 300) },
          })));
        };
        findings.push(...(await run()));
        if (s.keyboard) {
          findings.push(...(await keyboardChecks(page, target.path)));
          await page.goto(target.path, { waitUntil: 'networkidle' });
          findings.push(...(await dialogChecks(page, target.path, run)));
        }
        if (s.reflow) {
          await page.setViewportSize({ width: 320, height: 800 });
          await page.goto(target.path, { waitUntil: 'networkidle' });
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
          if (overflow > 1) findings.push({ id: `a11y:reflow:${target.path}`, severity: 'medium', title: 'Content needs horizontal scrolling at 320 px width', page: target.path, standard: 'WCAG 1.4.10', detail: `${overflow}px wider than the viewport` });
        }
      } catch (e) {
        findings.push({ id: `a11y:error:${target.path}`, severity: 'medium', title: 'Page could not be checked', page: target.path, detail: (e as Error).message.split('\n')[0] });
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
  // Accepted violations: matched by ID, honoured until they expire (FR-A11Y-04).
  const expired: string[] = [];
  for (const f of findings) {
    const b = baseline.find((x) => x.id === f.id);
    if (b && b.expires >= today) f.baselined = true;
    else if (b) expired.push(`${f.id} (expired ${b.expires}, owner ${b.owner})`);
  }
  writeIfChanged(join(ctx.scopeDir('accessibility'), 'findings.json'), json(findings));
  const live = findings.filter((f) => !f.baselined);
  return {
    scope: 'accessibility',
    verdict: verdictFrom(findings, 'medium'),
    summary: `${ctx.pages.length} page(s) checked against ${s.standard} with axe-core${s.keyboard ? ', keyboard and dialog focus checks' : ''}${s.reflow ? ', reflow at 320 px' : ''}: ${live.length} new issue(s), ${findings.length - live.length} accepted in the baseline, ${incomplete} item(s) axe could not decide (review by hand).`,
    metrics: { pages: ctx.pages.length, axePasses: passes, axeIncomplete: incomplete, newViolations: live.length },
    findings,
    notes: [...(expired.length ? [`Expired baseline entries now count again: ${expired.join('; ')}`] : []), MANUAL_REVIEW.join(' ')],
  };
}

// Accept current violations into the baseline: a reviewed, owned and expiring decision (FR-A11Y-04).
export function acceptIntoBaseline(file: string, findings: Finding[], owner: string, expires: string, reason: string): number {
  const current = loadBaseline(file);
  const ids = new Set(current.map((b) => b.id));
  const added = findings.filter((f) => f.id.startsWith('a11y:') && !f.baselined && !ids.has(f.id)).map((f) => ({ id: f.id, owner, expires, reason }));
  writeIfChanged(file, json([...current, ...added].sort((a, b) => a.id.localeCompare(b.id))));
  return added.length;
}
