import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { BrowserContext, Page, Response } from 'playwright-core';
import type { EnvironmentConfig } from '../config/schema.ts';
import { maskText } from '../importer/build.ts';
import { progress } from '../core/progress.ts';
import { hostAllowed } from '../commands/guard.ts';

// Deterministic crawler (FR-DIS-02..06): breadth-first within budgets, allowlisted hosts only,
// destructive actions never executed, pages represented by accessibility snapshots.

export interface Probe { value: string; valid: boolean; message: string }
export interface FieldObs {
  name: string;
  label: string;
  tag: string;
  type: string;
  required: boolean;
  min?: string;
  max?: string;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  options?: string[];
  probes: Probe[];
}
export interface FormObs { index: number; name: string; method: string; submit: string; fields: FieldObs[] }
export interface PageObs {
  role: string;
  url: string;
  path: string; // template, e.g. /products/{id}
  status: number;
  title: string;
  h1: string;
  depth: number;
  links: string[];
  buttons: string[];
  denied: string[]; // actions classified destructive and not executed
  dialogs: { trigger: string; text: string }[];
  tabs: string[];
  alerts: string[];
  forms: FormObs[];
  snapshot: string;
}
export interface ApiObs {
  role: string;
  page: string; // template of the page that made the call
  method: string;
  host: string;
  path: string; // template
  status: number;
  requestType?: string;
  requestKeys: string[];
  responseType?: string;
  responseShape?: unknown;
  sentCredentials: boolean;
}

export interface CrawlOptions {
  role: string;
  env: EnvironmentConfig;
  startPaths: string[];
  maxPages: number;
  depth: number;
  minutes: number;
  exclude: RegExp[];
  stopFile: string;
}

export interface CrawlResult {
  pages: PageObs[];
  api: ApiObs[];
  thirdParty: Record<string, number>;
  warnings: string[];
  stopped?: string;
}

const DESTRUCTIVE = /\b(delete|remove|destroy|purge|pay|purchase|buy|order now|place order|send|transfer|log ?out|sign ?out|unsubscribe|deactivate|cancel (my )?(account|subscription)|reset|wipe|confirm)\b/i;
const DESTRUCTIVE_HREF = /\/(logout|log-out|signout|sign-out|delete|remove|destroy|unsubscribe)(\/|$|\?)/i;
const CAPTCHA = /recaptcha|hcaptcha|turnstile|captcha|verify you are human/i;

export function pathTemplate(pathname: string): string {
  return pathname
    .split('/')
    .map((seg) => (/^\d+$/.test(seg) || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(seg) || /^[0-9a-f]{24,}$/i.test(seg) ? '{id}' : seg))
    .join('/') || '/';
}

export function isDestructive(text: string): boolean {
  return DESTRUCTIVE.test(text);
}

function shape(v: unknown, depth = 0): unknown {
  if (depth > 4) return 'any';
  if (Array.isArray(v)) return v.length ? [shape(v[0], depth + 1)] : [];
  if (v === null) return 'null';
  if (typeof v === 'object') return Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, shape((v as Record<string, unknown>)[k], depth + 1)]));
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  return typeof v;
}

// Runs in the page: structure only, plus client-side constraint probes that restore every value.
function extract() {
  const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const visible = (el: Element) => !!(el as HTMLElement).offsetParent || el.tagName === 'BODY';
  const labelOf = (el: HTMLElement): string => {
    const id = el.getAttribute('id');
    const byFor = id ? document.querySelector(`label[for="${CSS.escape(id)}"]`) : null;
    const wrap = el.closest('label');
    let wrapText = '';
    if (wrap) {
      const c = wrap.cloneNode(true) as HTMLElement;
      c.querySelectorAll('input, select, textarea').forEach((n) => n.remove());
      wrapText = text(c);
    }
    const raw = el.getAttribute('aria-label') || text(byFor) || wrapText || el.getAttribute('placeholder') || el.getAttribute('name') || '';
    return raw.replace(/\s+/g, ' ').trim();
  };
  const probe = (el: HTMLInputElement, value: string) => {
    const old = el.value;
    el.value = value;
    const r = { value, valid: el.checkValidity(), message: el.validationMessage };
    el.value = old;
    return r;
  };
  const forms = [...document.querySelectorAll('form')].filter(visible).map((f, index) => {
    const fields = [...f.querySelectorAll('input, select, textarea')]
      .filter((e) => !['hidden', 'submit', 'button', 'reset', 'image'].includes((e as HTMLInputElement).type))
      .map((e) => {
        const el = e as HTMLInputElement;
        const tag = el.tagName.toLowerCase();
        const type = tag === 'input' ? el.type : tag;
        const probes: { value: string; valid: boolean; message: string }[] = [];
        if (tag !== 'select' && type !== 'password' && type !== 'file' && type !== 'checkbox' && type !== 'radio') {
          if (el.required) probes.push(probe(el, ''));
          if (type === 'number') {
            const min = el.min !== '' ? Number(el.min) : undefined;
            const max = el.max !== '' ? Number(el.max) : undefined;
            if (min !== undefined) probes.push(probe(el, String(min - 1)), probe(el, String(min)));
            if (max !== undefined) probes.push(probe(el, String(max)), probe(el, String(max + 1)));
          }
          if (type === 'email') probes.push(probe(el, 'not-an-email'), probe(el, 'name@example.test'));
          if (type === 'url') probes.push(probe(el, 'not a url'), probe(el, 'https://example.test/'));
          if (el.pattern) probes.push(probe(el, 'x'));
        }
        const max = el.maxLength > 0 ? el.maxLength : undefined;
        const min = el.minLength > 0 ? el.minLength : undefined;
        return {
          name: el.name || el.id || '',
          label: labelOf(el),
          tag,
          type,
          required: el.required,
          ...(el.min ? { min: el.min } : {}),
          ...(el.max ? { max: el.max } : {}),
          ...(min ? { minLength: min } : {}),
          ...(max ? { maxLength: max } : {}),
          ...(el.pattern ? { pattern: el.pattern } : {}),
          ...(tag === 'select' ? { options: [...(el as unknown as HTMLSelectElement).options].map((o) => text(o)) } : {}),
          probes,
        };
      });
    const submit = f.querySelector('button[type="submit"], button:not([type]), input[type="submit"]');
    return { index, name: f.getAttribute('name') || f.getAttribute('id') || f.getAttribute('aria-label') || '', method: (f.getAttribute('method') || 'get').toLowerCase(), submit: submit ? text(submit) || (submit as HTMLInputElement).value : '', fields };
  });
  const links = [...document.querySelectorAll('a[href]')].filter(visible).map((a) => ({ href: (a as HTMLAnchorElement).href, text: text(a) }));
  const buttons = [...document.querySelectorAll('button, [role="button"], input[type="button"]')].filter(visible).map((b) => ({
    text: text(b) || b.getAttribute('aria-label') || '',
    popup: b.hasAttribute('aria-haspopup') || b.hasAttribute('aria-expanded'),
    tab: b.getAttribute('role') === 'tab',
    inForm: !!b.closest('form'),
  }));
  return {
    title: document.title,
    h1: text(document.querySelector('h1')),
    links,
    buttons,
    alerts: [...document.querySelectorAll('[role="alert"], [aria-live]')].map(text).filter(Boolean),
    forms,
    captcha: [...document.querySelectorAll('iframe')].some((f) => /recaptcha|hcaptcha|turnstile|captcha/i.test(f.src)),
  };
}

export async function crawl(ctx: BrowserContext, opts: CrawlOptions): Promise<CrawlResult> {
  const result: CrawlResult = { pages: [], api: [], thirdParty: {}, warnings: [] };
  const base = new URL(opts.env.baseUrl);
  const page: Page = await ctx.newPage();
  const minGap = 1000 / opts.env.rateLimitPerSecond;
  let last = 0;
  let currentPage = '/';
  const throttle = async () => {
    const wait = last + minGap - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    last = Date.now();
  };

  // Network capture (FR-DIS-06): shapes only, never bodies or credential values (NFR-SEC-02).
  page.on('response', async (res: Response) => {
    const req = res.request();
    if (!['xhr', 'fetch'].includes(req.resourceType())) return;
    const u = new URL(req.url());
    if (!hostAllowed(opts.env, u.href)) { result.thirdParty[u.host] = (result.thirdParty[u.host] ?? 0) + 1; return; }
    const headers = await req.allHeaders();
    let requestKeys: string[] = [];
    try { const b = req.postDataJSON(); if (b && typeof b === 'object') requestKeys = Object.keys(b).sort(); } catch { /* not JSON */ }
    let responseShape: unknown;
    const responseType = res.headers()['content-type']?.split(';')[0];
    if (responseType === 'application/json') { try { responseShape = shape(await res.json()); } catch { /* empty */ } }
    result.api.push({
      role: opts.role, page: currentPage, method: req.method(), host: u.host, path: pathTemplate(u.pathname), status: res.status(),
      ...(headers['content-type'] ? { requestType: headers['content-type'].split(';')[0] } : {}),
      requestKeys, ...(responseType ? { responseType } : {}), ...(responseShape !== undefined ? { responseShape } : {}),
      sentCredentials: !!(headers.cookie || headers.authorization),
    });
  });

  const queue = opts.startPaths.map((p) => ({ url: new URL(p, base).href, depth: 0 }));
  const seenUrls = new Set<string>();
  const perTemplate = new Map<string, number>();
  const deadline = Date.now() + opts.minutes * 60_000;

  while (queue.length && result.pages.length < opts.maxPages) {
    if (Date.now() > deadline) { result.warnings.push(`${opts.role}: time budget of ${opts.minutes} min reached`); break; }
    if (existsSync(opts.stopFile)) { result.stopped = 'kill switch (qeh stop)'; break; }
    const { url, depth } = queue.shift()!;
    const key = url.replace(/#.*$/, '');
    if (seenUrls.has(key)) continue;
    seenUrls.add(key);
    const tpl = pathTemplate(new URL(key).pathname);
    if ((perTemplate.get(tpl) ?? 0) >= 2) continue; // two instances per template are enough to infer it
    if (opts.exclude.some((re) => re.test(new URL(key).pathname))) continue;

    await throttle();
    currentPage = tpl;
    progress(`${opts.role}: page ${result.pages.length + 1}/${opts.maxPages} (depth ${depth}) ${new URL(key).pathname}`);
    let status = 0;
    try {
      const res = await page.goto(key, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      status = res?.status() ?? 0;
      await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => undefined);
    } catch (e) {
      result.warnings.push(`${opts.role}: ${key} failed to load: ${(e as Error).message.split('\n')[0]}`);
      continue;
    }
    const finalUrl = new URL(page.url());
    if (!hostAllowed(opts.env, finalUrl.href)) { result.warnings.push(`${opts.role}: ${key} redirected off the allowlist to ${finalUrl.host}; not followed`); continue; }
    const finalTpl = pathTemplate(finalUrl.pathname);
    if (finalTpl !== tpl) {
      // Redirected (for example to the sign-in page): record the redirect, then the target once.
      result.pages.push({ role: opts.role, url: key, path: tpl, status: 302, title: '', h1: '', depth, links: [], buttons: [], denied: [], dialogs: [], tabs: [], alerts: [], forms: [], snapshot: `redirect: ${finalTpl}` });
      const finalKey = finalUrl.href.replace(/#.*$/, '');
      if (seenUrls.has(finalKey) || (perTemplate.get(finalTpl) ?? 0) >= 2) continue;
      seenUrls.add(finalKey);
    }
    perTemplate.set(finalTpl, (perTemplate.get(finalTpl) ?? 0) + 1);
    currentPage = finalTpl;
    const data = await page.evaluate(extract);
    if (data.captcha || CAPTCHA.test(data.title)) { result.stopped = `CAPTCHA or bot check on ${finalTpl}; stopped as required (FR-DIS-13)`; break; }

    // Disclosure controls (dialogs, menus, tabs) are safe to open; destructive ones are never clicked.
    const dialogs: PageObs['dialogs'] = [];
    const denied = data.buttons.filter((b) => isDestructive(b.text)).map((b) => b.text);
    for (const b of data.buttons.filter((x) => x.popup && !x.inForm && !isDestructive(x.text) && x.text)) {
      try {
        await page.getByRole('button', { name: b.text, exact: true }).first().click({ timeout: 3_000 });
        const dlg = page.locator('dialog[open], [role="dialog"]:visible, [role="menu"]:visible').first();
        if (await dlg.isVisible({ timeout: 1_000 }).catch(() => false)) {
          // Copy without the dialog's own controls ("Close"), which are not part of its message.
          const copy = await dlg.evaluate((el) => {
            const c = el.cloneNode(true) as HTMLElement;
            c.querySelectorAll('button, [role="button"]').forEach((n) => n.remove());
            return c.textContent ?? '';
          });
          dialogs.push({ trigger: b.text, text: maskText(copy.replace(/\s+/g, ' ').trim()).text });
        }
        await page.keyboard.press('Escape');
      } catch { /* a control that cannot be opened is simply not recorded */ }
    }

    const snapshot = maskText(await page.locator('body').ariaSnapshot({ timeout: 10_000 }).catch(() => '')).text;
    const links = [...new Set(data.links.filter((l) => {
      try { const u = new URL(l.href); return hostAllowed(opts.env, u.href) && /^https?:$/.test(u.protocol) && !DESTRUCTIVE_HREF.test(u.pathname) && !isDestructive(l.text); } catch { return false; }
    }).map((l) => l.href.replace(/#.*$/, '')))].sort();
    for (const l of data.links) if (DESTRUCTIVE_HREF.test(l.href) || isDestructive(l.text)) denied.push(`link: ${l.text || l.href}`);

    result.pages.push({
      role: opts.role, url: finalUrl.href, path: finalTpl, status, title: maskText(data.title).text, h1: maskText(data.h1).text, depth,
      links: [...new Set(links.map((l) => pathTemplate(new URL(l).pathname)))].sort(),
      buttons: [...new Set(data.buttons.map((b) => b.text).filter(Boolean))].sort(),
      denied: [...new Set(denied)].sort(),
      dialogs,
      tabs: data.buttons.filter((b) => b.tab).map((b) => b.text),
      alerts: data.alerts.map((a) => maskText(a).text),
      forms: data.forms.map((f) => ({ ...f, fields: f.fields.map((x) => ({ ...x, label: maskText(x.label).text, options: x.options?.map((o) => maskText(o).text) })) })),
      snapshot,
    });
    if (depth < opts.depth) for (const l of links) if (!seenUrls.has(l)) queue.push({ url: l, depth: depth + 1 });
  }
  if (queue.length && result.pages.length >= opts.maxPages) result.warnings.push(`${opts.role}: page budget of ${opts.maxPages} reached`);
  await page.close();
  return result;
}

export const stopFile = (root: string) => join(root, '.qeh', 'stop');
