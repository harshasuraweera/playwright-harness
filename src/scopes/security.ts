import { spawnSync } from 'node:child_process';
import { containerRuntime, containerUrl } from '../core/container.ts';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { APIResponse, Browser } from 'playwright-core';
import YAML from 'yaml';
import { z } from 'zod';
import { hostAllowed } from '../commands/guard.ts';
import { readJson } from '../core/fsutil.ts';
import { credentialsFor } from '../discover/auth.ts';
import { playwrightLib } from '../discover/discover.ts';
import type { ApiOp } from '../discover/infer.ts';
import { type Finding, type ScopeContext, type ScopeResult, sessionFile, verdictFrom } from './common.ts';

// Security baseline (FR-SEC-01..07). Not a penetration test: passive checks by default, benign probes
// only in non-production with a signed-off scope file, and nothing at all without one (NFR-SAF-02).

export const ScopeFile = z.strictObject({
  owner: z.string().min(1),
  approver: z.string().min(1),
  approvedAt: z.string(),
  hosts: z.array(z.string()).min(1),
  window: z.strictObject({ from: z.string(), to: z.string() }),
  techniques: z.array(z.enum(['passive', 'active'])).min(1),
  notes: z.string().optional(),
});
export type SecurityScope = z.infer<typeof ScopeFile>;

export function checkScopeFile(ctx: ScopeContext, now = new Date()): { scope?: SecurityScope; error?: string } {
  const file = join(ctx.appDir, ctx.cfg.scopes.security.scopeFile);
  if (!existsSync(file)) return { error: `no signed-off scope file at apps/${ctx.app}/${ctx.cfg.scopes.security.scopeFile}; the security scope refuses to run without one` };
  const parsed = ScopeFile.safeParse(YAML.parse(readFileSync(file, 'utf8')));
  if (!parsed.success) return { error: `invalid scope file: ${z.prettifyError(parsed.error)}` };
  const s = parsed.data;
  const host = new URL(ctx.env.baseUrl).host;
  if (!s.hosts.includes(host)) return { error: `host ${host} is not listed in the signed-off scope file (${s.hosts.join(', ')})` };
  if (!hostAllowed(ctx.env, ctx.env.baseUrl)) return { error: `host ${host} is not in the environment allowlist` };
  if (now < new Date(s.window.from) || now > new Date(s.window.to)) return { error: `outside the approved time window ${s.window.from} - ${s.window.to}` };
  const mode = ctx.cfg.scopes.security.mode;
  if (mode === 'active' && !s.techniques.includes('active')) return { error: 'active checks are configured but the scope file allows only passive techniques' };
  if (mode === 'active' && ctx.env.class === 'production') return { error: 'active checks are refused in production-class environments' };
  return { scope: s };
}

const A = {
  misconfig: 'OWASP A05:2021 Security Misconfiguration',
  crypto: 'OWASP A02:2021 Cryptographic Failures',
  access: 'OWASP A01:2021 Broken Access Control',
  auth: 'OWASP A07:2021 Identification and Authentication Failures',
  injection: 'OWASP A03:2021 Injection',
};

const evidenceOf = (res: APIResponse, method = 'GET') => ({ request: `${method} ${res.url()}`, status: res.status(), headers: Object.fromEntries(Object.entries(res.headers()).filter(([k]) => !/^(set-)?cookie$|authorization/i.test(k))) });

function headerChecks(res: APIResponse, path: string, https: boolean): Finding[] {
  return headerFindings(res.headers(), path, https, evidenceOf(res));
}

export function headerFindings(h: Record<string, string>, path: string, https: boolean, ev: Record<string, unknown> = {}): Finding[] {
  const out: Finding[] = [];
  const add = (key: string, severity: Finding['severity'], title: string, standard: string, detail?: string) => out.push({ id: `sec:${key}:${path}`, severity, title, page: path, standard, ...(detail ? { detail } : {}), evidence: ev });
  const csp = h['content-security-policy'];
  if (!csp) add('csp-missing', 'medium', 'Content-Security-Policy header is missing', `${A.misconfig}; ASVS 14.4.3`);
  else if (/script-src[^;]*'unsafe-inline'|default-src[^;]*'unsafe-inline'(?![^;]*script-src)/.test(csp)) add('csp-unsafe-inline', 'low', "CSP allows 'unsafe-inline' scripts", `${A.misconfig}; ASVS 14.4.3`, csp);
  if (h['x-content-type-options']?.toLowerCase() !== 'nosniff') add('nosniff-missing', 'medium', 'X-Content-Type-Options: nosniff is missing', `${A.misconfig}; ASVS 14.4.4`);
  if (!h['x-frame-options'] && !/frame-ancestors/.test(csp ?? '')) add('clickjacking', 'medium', 'Neither X-Frame-Options nor CSP frame-ancestors is set', `${A.misconfig}; ASVS 14.4.7`);
  if (!h['referrer-policy']) add('referrer-policy-missing', 'low', 'Referrer-Policy header is missing', `${A.misconfig}; ASVS 14.4.6`);
  if (https && !h['strict-transport-security']) add('hsts-missing', 'medium', 'Strict-Transport-Security header is missing', `${A.crypto}; ASVS 14.4.5`);
  for (const name of ['server', 'x-powered-by', 'x-aspnet-version']) {
    if (h[name] && /\d/.test(h[name]!)) add(`disclosure-${name}`, 'low', `${name} header discloses a version`, `${A.misconfig}; ASVS 14.3.3`, h[name]);
  }
  return out;
}

export function cookieChecks(setCookies: string[], path: string, https: boolean): Finding[] {
  const out: Finding[] = [];
  for (const c of setCookies) {
    const name = c.split('=')[0]!.trim();
    const attrs = c.toLowerCase();
    if (/max-age=0|expires=thu, 01 jan 1970/.test(attrs)) continue; // a deletion, not a session cookie
    const sessionLike = /sess|sid|token|auth|jwt/i.test(name);
    if (sessionLike && !/;\s*httponly/.test(attrs)) out.push({ id: `sec:cookie-httponly:${name}`, severity: 'high', title: `Session cookie "${name}" lacks HttpOnly`, page: path, standard: `${A.auth}; ASVS 3.4.2` });
    if (https && !/;\s*secure/.test(attrs)) out.push({ id: `sec:cookie-secure:${name}`, severity: 'medium', title: `Cookie "${name}" lacks Secure on HTTPS`, page: path, standard: `${A.crypto}; ASVS 3.4.1` });
    if (!/;\s*samesite=/.test(attrs)) out.push({ id: `sec:cookie-samesite:${name}`, severity: 'low', title: `Cookie "${name}" has no SameSite attribute`, page: path, standard: `${A.access}; ASVS 3.4.3` });
  }
  return out;
}

const STACK = /\bat [\w$.<>]+ \(.+:\d+:\d+\)|Traceback \(most recent call last\)|java\.lang\.\w+Exception|System\.\w+Exception|PHP (Fatal|Warning)/;

async function sessionChecks(browser: Browser, ctx: ScopeContext, role: string, protectedPath: string | undefined): Promise<Finding[]> {
  const out: Finding[] = [];
  const base = ctx.env.baseUrl;
  const loginUrl = new URL(ctx.cfg.discovery.loginUrl, base).href;
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(loginUrl);
    const before = (await context.cookies()).map((c) => `${c.name}=${c.value}`);
    const creds = credentialsFor(ctx.cfg.roles[role]!, role);
    const pw = page.locator('input[type="password"]').first();
    const form = page.locator('form', { has: pw }).first();
    await form.locator('input:not([type="password"]):not([type="hidden"])').first().fill(creds.username);
    await pw.fill(creds.password);
    await pw.press('Enter');
    await page.waitForLoadState('networkidle').catch(() => undefined);
    const after = await context.cookies();
    // Session fixation (FR-SEC-03): an identifier present before sign-in must not survive it unchanged.
    for (const c of after) if (before.includes(`${c.name}=${c.value}`) && /sess|sid|token|auth/i.test(c.name)) {
      out.push({ id: `sec:session-fixation:${c.name}`, severity: 'high', title: `Session cookie "${c.name}" is not renewed at sign-in`, standard: `${A.auth}; ASVS 3.2.1` });
    }
    if (!protectedPath) return out;
    const saved = after;
    await page.goto(new URL(ctx.cfg.discovery.logoutUrl, base).href);
    // Logout must invalidate the session on the server, not just in the browser.
    const replay = await browser.newContext();
    try {
      await replay.addCookies(saved);
      const p2 = await replay.newPage();
      const res = await p2.goto(new URL(protectedPath, base).href);
      const stillIn = (res?.status() ?? 0) < 400 && new URL(p2.url()).pathname === new URL(protectedPath, base).pathname && !(await p2.locator('input[type="password"]').count());
      if (stillIn) out.push({ id: `sec:logout-reuse:${role}`, severity: 'high', title: 'Session cookies still work after logout', page: protectedPath, standard: `${A.auth}; ASVS 3.3.1`, detail: `role ${role}: replayed cookies opened ${protectedPath} after ${ctx.cfg.discovery.logoutUrl}` });
    } finally {
      await replay.close();
    }
  } catch (e) {
    out.push({ id: `sec:session-check-error:${role}`, severity: 'info', title: 'Session checks could not run', detail: (e as Error).message.split('\n')[0] });
  } finally {
    await context.close();
  }
  return out;
}

// ---- OWASP ZAP baseline (FR-SEC-05) ----

interface ZapAlert { pluginid: string; alert: string; riskcode: string; confidence?: string; count?: string; cweid?: string; wascid?: string; solution?: string; instances?: { uri: string; method?: string }[] }

const ZAP_RISK: Record<string, Finding['severity']> = { '0': 'info', '1': 'low', '2': 'medium', '3': 'high' };
const strip = (html = '') => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

// Alerts about ZAP itself (for example "ZAP is Out of Date") describe the scanner, not the application.
const SCANNER_ALERTS = new Set(['10116']);

export function zapFindings(report: { site?: { '@name'?: string; alerts?: (ZapAlert & { alertRef?: string })[] }[] }): Finding[] {
  const out: Finding[] = [];
  for (const site of report.site ?? []) {
    for (const a of site.alerts ?? []) {
      if (SCANNER_ALERTS.has(a.pluginid)) continue;
      const first = a.instances?.[0]?.uri;
      out.push({
        // One plugin can raise several alerts (CSP directives), so the alert reference keeps IDs distinct.
        id: `zap:${a.alertRef ?? a.pluginid}:${first ? new URL(first).pathname : site['@name'] ?? ''}`,
        severity: ZAP_RISK[a.riskcode] ?? 'info',
        title: a.alert,
        ...(first ? { page: new URL(first).pathname } : {}),
        standard: `ZAP ${a.pluginid}${a.cweid && a.cweid !== '-1' ? `; CWE-${a.cweid}` : ''}${a.wascid && a.wascid !== '-1' ? `; WASC-${a.wascid}` : ''}`,
        detail: `${a.count ?? a.instances?.length ?? 1} instance(s)${first ? `, e.g. ${a.instances![0]!.method ?? 'GET'} ${first}` : ''}. ${strip(a.solution).slice(0, 160)}`,
        evidence: { instances: (a.instances ?? []).slice(0, 5) },
      });
    }
  }
  return out;
}

function runZap(ctx: ScopeContext, dir: string): { findings: Finding[]; note: string } {
  const z = ctx.cfg.scopes.security.zap;
  const rt = containerRuntime();
  if (!rt) return { findings: [], note: 'ZAP skipped: no container runtime (Docker or nerdctl) is running' };
  const target = containerUrl(ctx.env.baseUrl);
  const args = ['run', '--rm', ...target.args, '-v', `${dir}:/zap/wrk/:rw`, z.image, 'zap-baseline.py', '-t', target.url, '-J', 'zap-report.json', '-I'];
  const r = spawnSync(rt, args, { encoding: 'utf8', timeout: 20 * 60_000 });
  const report = readJson<{ site?: { alerts?: ZapAlert[] }[] }>(join(dir, 'zap-report.json'));
  if (!report) return { findings: [], note: `ZAP did not produce a report (exit ${r.status}): ${(r.stderr || r.stdout).trim().split('\n').slice(-1)[0] ?? ''}` };
  return { findings: zapFindings(report), note: `ZAP baseline with ${z.image}${/:stable$|:latest$/.test(z.image) ? ' (pin an exact tag for reproducible scans)' : ''}` };
}

export async function security(ctx: ScopeContext): Promise<ScopeResult> {
  const cfg = ctx.cfg.scopes.security;
  const gate = checkScopeFile(ctx);
  if (gate.error) return { scope: 'security', verdict: 'fail', summary: `Refused: ${gate.error}.`, findings: [{ id: 'sec:refused', severity: 'high', title: 'Security scope refused to run', detail: gate.error }] };
  const https = new URL(ctx.env.baseUrl).protocol === 'https:';
  const findings: Finding[] = [];
  const notes: string[] = [];
  if (!https && ctx.env.class !== 'local') findings.push({ id: 'sec:no-tls', severity: 'high', title: 'Application is served without TLS', standard: `${A.crypto}; ASVS 9.1.1` });
  const browser = await playwrightLib(ctx.root).chromium.launch();
  try {
    const seenCookies = new Set<string>();
    for (const target of ctx.pages) {
      const context = await browser.newContext({ baseURL: ctx.env.baseUrl, storageState: sessionFile(ctx, target.role) });
      try {
        const page = await context.newPage();
        const insecure: string[] = [];
        page.on('request', (r) => { if (https && r.url().startsWith('http://')) insecure.push(r.url()); });
        const nav = await page.goto(target.path, { waitUntil: 'networkidle' });
        const res = await context.request.get(target.path, { maxRedirects: 0, failOnStatusCode: false });
        findings.push(...headerChecks(res, target.path, https));
        const cookies = res.headersArray().filter((x) => x.name.toLowerCase() === 'set-cookie').map((x) => x.value).filter((c) => !seenCookies.has(c.split('=')[0]!));
        cookies.forEach((c) => seenCookies.add(c.split('=')[0]!));
        findings.push(...cookieChecks(cookies, target.path, https));
        if (insecure.length) findings.push({ id: `sec:mixed-content:${target.path}`, severity: 'medium', title: 'HTTPS page loads resources over HTTP', page: target.path, standard: `${A.crypto}; ASVS 14.4.x`, detail: insecure.slice(0, 5).join(', ') });
        if (!nav) notes.push(`${target.path}: no navigation response`);
      } finally {
        await context.close();
      }
    }
    // Sign-in responses set the session cookie; check its flags too.
    const login = await browser.newContext();
    try {
      const role = Object.keys(ctx.cfg.roles)[0];
      if (role) {
        const page = await login.newPage();
        const setCookies: string[] = [];
        page.on('response', async (r) => { for (const h of await r.headersArray()) if (h.name.toLowerCase() === 'set-cookie') setCookies.push(h.value); });
        await page.goto(new URL(ctx.cfg.discovery.loginUrl, ctx.env.baseUrl).href);
        const creds = credentialsFor(ctx.cfg.roles[role]!, role);
        const pw = page.locator('input[type="password"]').first();
        await page.locator('form', { has: pw }).first().locator('input:not([type="password"]):not([type="hidden"])').first().fill(creds.username);
        await pw.fill(creds.password);
        await pw.press('Enter');
        await page.waitForLoadState('networkidle').catch(() => undefined);
        findings.push(...cookieChecks(setCookies.filter((c) => !seenCookies.has(c.split('=')[0]!)), ctx.cfg.discovery.loginUrl, https));
      }
    } catch (e) {
      notes.push(`sign-in cookie check skipped: ${(e as Error).message.split('\n')[0]}`);
    } finally {
      await login.close();
    }

    // Information disclosure in error pages.
    const anon = await browser.newContext({ baseURL: ctx.env.baseUrl });
    try {
      const res = await anon.request.get(`/qeh-does-not-exist-${ctx.runId}`, { failOnStatusCode: false });
      const body = await res.text();
      if (STACK.test(body)) findings.push({ id: 'sec:stack-trace', severity: 'medium', title: 'Error page shows a stack trace', standard: `${A.misconfig}; ASVS 7.4.1`, evidence: evidenceOf(res) });
      // CORS: a foreign origin must not be echoed back with credentials allowed.
      const inventory = readJson<ApiOp[]>(join(ctx.appDir, 'model', 'api-inventory.json')) ?? [];
      for (const op of inventory.filter((o) => o.method === 'GET' && !o.path.includes('{')).slice(0, 10)) {
        const r = await anon.request.get(op.path.replace(/^\//, ''), { headers: { origin: 'https://qeh-foreign-origin.example' }, failOnStatusCode: false });
        const acao = r.headers()['access-control-allow-origin'];
        const creds = r.headers()['access-control-allow-credentials'] === 'true';
        if (acao === 'https://qeh-foreign-origin.example' || (acao === '*' && creds)) findings.push({ id: `sec:cors:${op.path}`, severity: 'high', title: 'API trusts any origin', page: op.path, standard: `${A.access}; ASVS 14.5.3`, detail: `Access-Control-Allow-Origin: ${acao}${creds ? ' with credentials' : ''}`, evidence: evidenceOf(r) });
      }
    } finally {
      await anon.close();
    }

    // Authorization (FR-SEC-02): routes the permission matrix says a role must not open stay closed.
    const access = ctx.model?.access ?? {};
    for (const [path, byRole] of Object.entries(access)) {
      for (const [role, verdict] of Object.entries(byRole)) {
        if (verdict !== 'forbidden' && verdict !== 'login') continue;
        const c = await browser.newContext({ baseURL: ctx.env.baseUrl, ...(role !== 'anonymous' ? { storageState: sessionFile(ctx, role) } : {}) });
        try {
          const p = await c.newPage();
          const sample = ctx.model!.pages[path]?.sample ?? path;
          const r = await p.goto(sample);
          const opened = (r?.status() ?? 0) < 400 && new URL(p.url()).pathname === sample && !(await p.locator('input[type="password"]').count());
          if (opened) findings.push({ id: `sec:access:${path}:${role}`, severity: 'high', title: `${role} can open a page the permission matrix denies`, page: path, standard: `${A.access}; ASVS 4.1.1`, detail: `expected ${verdict}` });
        } finally {
          await c.close();
        }
      }
    }
    if (!ctx.model) notes.push('No app model: authorization checks need "qeh discover" for the permission matrix; object-level access is covered by the API cross-user cases.');

    // Sessions (FR-SEC-03): fixation and logout invalidation, for each role with credentials.
    const protectedPath = Object.entries(access).find(([, a]) => a.anonymous === 'login')?.[0];
    const sample = protectedPath ? ctx.model!.pages[protectedPath]?.sample ?? protectedPath : undefined;
    for (const role of Object.keys(ctx.cfg.roles)) findings.push(...(await sessionChecks(browser, ctx, role, sample)));

    // Optional ZAP baseline: passive spidering and checks, within the same signed-off scope.
    if (cfg.zap.enabled) {
      const zap = runZap(ctx, ctx.scopeDir('security'));
      findings.push(...zap.findings);
      notes.push(zap.note);
    }

    // Benign active probes (FR-SEC-04): only with mode active, a scope file allowing it, and never in production.
    if (cfg.mode === 'active') {
      const marker = `qeh${ctx.runId.slice(-4)}"'<x>`;
      for (const target of ctx.pages) {
        const c = await browser.newContext({ baseURL: ctx.env.baseUrl, storageState: sessionFile(ctx, target.role) });
        try {
          const r = await c.request.get(`${target.path}${target.path.includes('?') ? '&' : '?'}q=${encodeURIComponent(marker)}`, { failOnStatusCode: false });
          const body = await r.text();
          if (body.includes(marker)) findings.push({ id: `sec:reflected:${target.path}`, severity: 'high', title: 'Query input is reflected without encoding', page: target.path, standard: `${A.injection}; ASVS 5.3.3`, evidence: evidenceOf(r) });
          if (/SQL syntax|SQLSTATE|ORA-\d{5}|sqlite3?\.|mysql_/i.test(body)) findings.push({ id: `sec:sql-error:${target.path}`, severity: 'high', title: 'Database error message in response', page: target.path, standard: `${A.injection}; ASVS 7.4.1` });
        } finally {
          await c.close();
        }
      }
    }
  } finally {
    await browser.close();
  }
  return {
    scope: 'security',
    verdict: verdictFrom(findings, cfg.failOn),
    summary: `${cfg.mode} baseline on ${ctx.pages.length} page(s) within the scope signed off by ${gate.scope!.approver}: headers, cookies, CORS, mixed content, disclosure, TLS, authorization and session checks. This is a baseline, not a penetration test.`,
    findings,
    notes,
  };
}
