// Runtime entry "@harshasuraweera/playwright-harness/api" for generated API tests. Imports only types from @playwright/test.
import { existsSync } from 'node:fs';
import type { APIRequestContext, APIResponse, PlaywrightWorkerArgs } from '@playwright/test';
import { Ajv, type ValidateFunction } from 'ajv';

export interface Security { in: string; name: string; scheme?: string }
export interface Step {
  operation: string;
  method: string;
  path: string;
  role?: string;
  auth?: 'invalid';
  pathParams?: Record<string, unknown>;
  query?: Record<string, unknown>;
  body?: unknown;
  rawBody?: string;
  contentType?: string;
  save?: Record<string, string>;
  // Expectations live in the generated test; requests may omit them.
  expectStatus?: number[];
  schema?: Record<string, unknown>;
}

const ajv = new Ajv({ allErrors: true, strict: false, validateFormats: false });
const compiled = new Map<string, ValidateFunction>();

// "$pad:<n>" stands for n characters, so oversize payloads need no large case files.
function expand(v: unknown): unknown {
  if (typeof v === 'string') { const m = /^\$pad:(\d+)$/.exec(v); return m ? 'x'.repeat(Number(m[1])) : v; }
  if (Array.isArray(v)) return v.map(expand);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, expand(x)]));
  return v;
}

function allowedHosts(): string[] | undefined {
  try {
    const cfg = JSON.parse(process.env.QEH_RESOLVED ?? '');
    const env = cfg.environments[cfg.defaultEnvironment];
    return [new URL(env.baseUrl).host, ...env.allowlist];
  } catch {
    return undefined;
  }
}

export class ApiSession {
  private contexts = new Map<string, APIRequestContext>();
  readonly vars: Record<string, unknown> = {};
  private readonly base: string;
  private readonly playwright: PlaywrightWorkerArgs['playwright'];
  private readonly security?: Security;

  constructor(playwright: PlaywrightWorkerArgs['playwright'], baseURL: string, server: string, security?: Security) {
    this.playwright = playwright;
    this.security = security;
    const url = new URL(server, baseURL.endsWith('/') ? baseURL : `${baseURL}/`);
    const hosts = allowedHosts();
    if (hosts && !hosts.some((h) => (h.startsWith('*.') ? url.host.endsWith(h.slice(1)) : h === url.host))) {
      throw new Error(`qeh: API host ${url.host} is not in the environment allowlist (${hosts.join(', ')})`);
    }
    this.base = url.href.endsWith('/') ? url.href : `${url.href}/`;
  }

  private async context(step: Step): Promise<APIRequestContext> {
    const key = step.auth === 'invalid' ? '#invalid' : step.role ?? '#anonymous';
    let ctx = this.contexts.get(key);
    if (ctx) return ctx;
    const headers: Record<string, string> = {};
    let storageState: string | undefined;
    if (step.auth === 'invalid' && this.security) {
      if (this.security.in === 'cookie') headers.cookie = `${this.security.name}=qeh-invalid-session`;
      else if (this.security.scheme === 'bearer' || this.security.name.toLowerCase() === 'authorization') headers.authorization = 'Bearer qeh-invalid-token';
      else headers[this.security.name] = 'qeh-invalid-key';
    } else if (step.role) {
      storageState = `auth/${step.role}.json`;
      if (!existsSync(storageState)) throw new Error(`qeh: no session for role "${step.role}" (${storageState}); run the suite with "qeh run" and credentials in .env`);
    }
    ctx = await this.playwright.request.newContext({ baseURL: this.base, extraHTTPHeaders: headers, ...(storageState ? { storageState } : {}) });
    this.contexts.set(key, ctx);
    return ctx;
  }

  url(step: Step): string {
    const path = step.path.replace(/\{(\w+)\}/g, (_m, name: string) => {
      const raw = step.pathParams?.[name];
      const v = typeof raw === 'string' && raw.startsWith('$') ? this.vars[raw.slice(1)] : raw;
      if (v === undefined) throw new Error(`qeh: no value for path parameter ${name}`);
      return encodeURIComponent(String(v));
    });
    return path.replace(/^\//, '');
  }

  async send(step: Step): Promise<APIResponse> {
    const ctx = await this.context(step);
    const options: Parameters<APIRequestContext['fetch']>[1] = { method: step.method, failOnStatusCode: false };
    if (step.rawBody !== undefined) { options.data = step.rawBody; options.headers = { 'content-type': step.contentType ?? 'text/plain' }; }
    else if (step.body !== undefined) options.data = expand(step.body);
    if (step.query) options.params = Object.fromEntries(Object.entries(step.query).map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : String(v)]));
    const res = await ctx.fetch(this.url(step), options);
    if (step.save && res.ok()) {
      const body = await res.json().catch(() => ({}));
      for (const [v, prop] of Object.entries(step.save)) this.vars[v] = (body as Record<string, unknown>)[prop];
    }
    return res;
  }

  async schemaErrors(res: APIResponse, schema: Record<string, unknown>): Promise<string[]> {
    let body: unknown;
    try { body = await res.json(); } catch { return ['response body is not JSON']; }
    const key = JSON.stringify(schema);
    let validate = compiled.get(key);
    if (!validate) { validate = ajv.compile(schema); compiled.set(key, validate); }
    return validate(body) ? [] : (validate.errors ?? []).map((e) => `${e.instancePath || '(root)'} ${e.message}`);
  }

  // Cleanup never fails the test; it removes what the setup created.
  async cleanup(steps: Step[]): Promise<void> {
    for (const s of steps) {
      try { if (Object.values(s.pathParams ?? {}).every((v) => typeof v !== 'string' || !v.startsWith('$') || this.vars[v.slice(1)] !== undefined)) await this.send(s); } catch { /* best effort */ }
    }
  }

  async dispose(): Promise<void> {
    for (const c of this.contexts.values()) await c.dispose();
  }
}
