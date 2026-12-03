import type { ApiObs, FieldObs, FormObs, PageObs } from './crawl.ts';

// Turns crawl observations into the app model, the API inventory, an inferred OpenAPI description,
// business-rule hypotheses and a risk map. Pure functions over sorted data, so output is deterministic.

export type Access = 'ok' | 'login' | 'forbidden' | 'not-found' | 'error';

export interface ModelPage {
  path: string;
  sample: string; // a concrete path that was visited
  type: 'login' | 'form' | 'list' | 'detail' | 'content' | 'error';
  title: string;
  h1: string;
  forms: FormObs[];
  dialogs: { trigger: string; text: string }[];
  tabs: string[];
  alerts: string[];
  links: string[];
  denied: string[];
  api: string[];
  snapshots: Record<string, string>;
}

export interface AppModel {
  schemaVersion: 1;
  app: string;
  env: string;
  baseUrl: string;
  roles: string[];
  pages: Record<string, ModelPage>;
  navigation: [string, string][];
  access: Record<string, Record<string, Access>>;
  thirdParty: string[];
}

export interface ApiOp {
  method: string;
  path: string;
  statuses: Record<string, number[]>;
  requestTypes: string[];
  requestKeys: string[];
  responseType?: string;
  responseShape?: unknown;
  credentials: boolean;
  pages: string[];
}

const sortObj = <T>(o: Record<string, T>): Record<string, T> => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]!]));

function pageType(p: PageObs, path: string): ModelPage['type'] {
  if (p.status >= 400) return 'error';
  if (p.forms.some((f) => f.fields.some((x) => x.type === 'password'))) return 'login';
  if (path.includes('{id}')) return 'detail';
  if (p.forms.some((f) => f.fields.length >= 2)) return 'form';
  if (/^\s*- (table|list)\b/m.test(p.snapshot)) return 'list';
  return 'content';
}

export function buildModel(app: string, env: string, baseUrl: string, roles: string[], pages: PageObs[], api: ApiObs[], access: AppModel['access'], thirdParty: string[], snapshotRef: (path: string, role: string) => string): AppModel {
  const byPath = new Map<string, PageObs[]>();
  for (const p of pages) if (p.status !== 302) (byPath.get(p.path) ?? byPath.set(p.path, []).get(p.path)!).push(p);
  const modelPages: Record<string, ModelPage> = {};
  for (const [path, obs] of byPath) {
    // Prefer the richest successful observation (most forms and fields) as the page's description.
    const best = [...obs].filter((o) => o.status < 400).sort((a, b) => b.forms.reduce((n, f) => n + f.fields.length, 0) - a.forms.reduce((n, f) => n + f.fields.length, 0) || a.role.localeCompare(b.role))[0] ?? obs[0]!;
    const calls = [...new Set(api.filter((a) => a.page === path).map((a) => `${a.method} ${a.path}`))].sort();
    modelPages[path] = {
      path,
      sample: new URL(best.url).pathname,
      type: pageType(best, path),
      title: best.title,
      h1: best.h1,
      forms: best.forms,
      dialogs: best.dialogs,
      tabs: best.tabs,
      alerts: best.alerts,
      links: [...new Set(obs.flatMap((o) => o.links))].sort(),
      denied: [...new Set(obs.flatMap((o) => o.denied))].sort(),
      api: calls,
      snapshots: Object.fromEntries([...new Set(obs.map((o) => o.role))].sort().map((r) => [r, snapshotRef(path, r)])),
    };
  }
  const nav = new Set<string>();
  for (const p of pages) for (const l of p.links) if (l !== p.path) nav.add(`${p.path}\u0000${l}`);
  return {
    schemaVersion: 1, app, env, baseUrl, roles,
    pages: sortObj(modelPages),
    navigation: [...nav].sort().map((e) => e.split('\u0000') as [string, string]),
    access: sortObj(Object.fromEntries(Object.entries(access).map(([k, v]) => [k, sortObj(v)]))),
    thirdParty: [...thirdParty].sort(),
  };
}

export function buildInventory(api: ApiObs[]): ApiOp[] {
  const ops = new Map<string, ApiOp>();
  for (const a of api) {
    const key = `${a.method} ${a.path}`;
    const op = ops.get(key) ?? { method: a.method, path: a.path, statuses: {}, requestTypes: [], requestKeys: [], credentials: false, pages: [] };
    op.statuses[a.role] = [...new Set([...(op.statuses[a.role] ?? []), a.status])].sort();
    if (a.requestType && !op.requestTypes.includes(a.requestType)) op.requestTypes.push(a.requestType);
    op.requestKeys = [...new Set([...op.requestKeys, ...a.requestKeys])].sort();
    if (a.responseType && a.status < 400) { op.responseType = a.responseType; op.responseShape ??= a.responseShape; }
    op.credentials ||= a.sentCredentials;
    if (!op.pages.includes(a.page)) op.pages.push(a.page);
    ops.set(key, op);
  }
  return [...ops.values()].map((o) => ({ ...o, statuses: sortObj(o.statuses), requestTypes: o.requestTypes.sort(), pages: o.pages.sort() })).sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
}

function schemaOf(shape: unknown): Record<string, unknown> {
  if (Array.isArray(shape)) return { type: 'array', items: shape.length ? schemaOf(shape[0]) : {} };
  if (shape && typeof shape === 'object') {
    const props = Object.fromEntries(Object.entries(shape).map(([k, v]) => [k, schemaOf(v)]));
    return { type: 'object', properties: props, required: Object.keys(props) };
  }
  if (shape === 'null' || shape === 'any' || shape === undefined) return {};
  return { type: shape };
}

// An OpenAPI 3.0 description of the observed API (FR-DIS-06), for review and for the API scope.
export function inferOpenApi(app: string, baseUrl: string, ops: ApiOp[]): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const op of ops) {
    const statuses = [...new Set(Object.values(op.statuses).flat())].sort();
    const params = [...op.path.matchAll(/\{(\w+)\}/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } }));
    const responses = Object.fromEntries(statuses.map((s) => [String(s), {
      description: `observed ${s}`,
      ...(s < 400 && op.responseType === 'application/json' && op.responseShape !== undefined ? { content: { 'application/json': { schema: schemaOf(op.responseShape) } } } : {}),
    }]));
    (paths[op.path] ??= {})[op.method.toLowerCase()] = {
      operationId: `${op.method.toLowerCase()}${op.path.replace(/\{(\w+)\}/g, 'By-$1').split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join('')}`,
      'x-qeh-observed-on': op.pages,
      ...(params.length ? { parameters: params } : {}),
      ...(op.requestKeys.length ? { requestBody: { content: { [op.requestTypes[0] ?? 'application/json']: { schema: { type: 'object', properties: Object.fromEntries(op.requestKeys.map((k) => [k, {}])) } } } } } : {}),
      ...(op.credentials ? { security: [{ observedSession: [] }] } : {}),
      responses,
    };
  }
  return {
    openapi: '3.0.3',
    info: { title: `${app} (inferred by qeh discover)`, version: 'observed', description: 'Inferred from traffic seen during discovery. Shapes only; review before relying on it.' },
    servers: [{ url: new URL(baseUrl).origin }],
    components: { securitySchemes: { observedSession: { type: 'apiKey', in: 'cookie', name: 'session' } } },
    paths: sortObj(paths),
  };
}

// ---- Business-rule hypotheses (FR-DIS-07, FR-DIS-08) ----

export interface Hypothesis {
  key: string; // stable identity across re-discovery
  kind: string;
  statement: string;
  page: string;
  roles: string[];
  confidence: 'high' | 'medium' | 'low';
  evidence: { kind: string; ref: string; detail?: string }[];
  probe?: { field: string; values?: { value: string; valid: boolean }[]; min?: string; max?: string; maxLength?: number; options?: string[] };
}

const q = (s: string) => `"${s}"`;
const formName = (f: FormObs) => f.submit || f.name || `form ${f.index + 1}`;

function fieldRules(path: string, f: FormObs, x: FieldObs, roles: string[], ref: string): Hypothesis[] {
  const label = x.label || x.name;
  const base = { page: path, roles };
  const ev = (kind: string, detail?: string) => ({ kind, ref: `${ref}/forms/${f.index}/fields/${x.name || label}`, ...(detail ? { detail } : {}) });
  const probe = (v: string) => x.probes.find((p) => p.value === v);
  const out: Hypothesis[] = [];
  const id = `${path}|${f.index}|${x.name || label}`;
  if (x.type === 'password') return out;
  // A required select without an empty option always has a value, so "required" is not observable there.
  if (x.required && !(x.tag === 'select' && !x.options?.includes(''))) {
    const empty = probe('');
    out.push({ ...base, key: `field-required|${id}`, kind: 'field-required', statement: `${q(label)} is required in the ${q(formName(f))} form on ${path}.`, confidence: empty && !empty.valid ? 'high' : 'medium', evidence: [ev('ui-validation', 'required attribute'), ...(empty ? [ev('probe', `empty value rejected: ${empty.message || 'invalid'}`)] : [])], probe: { field: label } });
  }
  if (x.type === 'number' && (x.min !== undefined || x.max !== undefined)) {
    const lo = x.min !== undefined ? [probe(String(Number(x.min) - 1)), probe(x.min)] : [];
    const hi = x.max !== undefined ? [probe(x.max), probe(String(Number(x.max) + 1))] : [];
    const consistent = [...lo, ...hi].every(Boolean) && (!lo.length || (!lo[0]!.valid && lo[1]!.valid)) && (!hi.length || (hi[0]!.valid && !hi[1]!.valid));
    const range = x.min !== undefined && x.max !== undefined ? `values from ${x.min} to ${x.max}` : x.min !== undefined ? `values of at least ${x.min}` : `values of at most ${x.max}`;
    out.push({ ...base, key: `field-range|${id}`, kind: 'field-range', statement: `${q(label)} accepts ${range}; values outside are rejected.`, confidence: consistent ? 'high' : 'medium', evidence: [ev('ui-validation', `min=${x.min ?? '-'} max=${x.max ?? '-'}`), ...[...lo, ...hi].filter(Boolean).map((p) => ev('probe', `${p!.value} -> ${p!.valid ? 'accepted' : 'rejected'}`))], probe: { field: label, ...(x.min !== undefined ? { min: x.min } : {}), ...(x.max !== undefined ? { max: x.max } : {}) } });
  }
  if (x.maxLength) out.push({ ...base, key: `field-length|${id}`, kind: 'field-length', statement: `${q(label)} accepts at most ${x.maxLength} characters.`, confidence: 'medium', evidence: [ev('ui-validation', `maxlength=${x.maxLength}`)], probe: { field: label, maxLength: x.maxLength } });
  if (x.type === 'email' || x.type === 'url') {
    const bad = probe(x.type === 'email' ? 'not-an-email' : 'not a url');
    const good = probe(x.type === 'email' ? 'name@example.test' : 'https://example.test/');
    out.push({ ...base, key: `field-format|${id}`, kind: 'field-format', statement: `${q(label)} must be a valid ${x.type === 'email' ? 'email address' : 'URL'}.`, confidence: bad && !bad.valid && good?.valid ? 'high' : 'medium', evidence: [ev('ui-validation', `type=${x.type}`), ...[bad, good].filter(Boolean).map((p) => ev('probe', `${p!.value} -> ${p!.valid ? 'accepted' : 'rejected'}`))], probe: { field: label, values: [bad, good].filter(Boolean).map((p) => ({ value: p!.value, valid: p!.valid })) } });
  }
  if (x.pattern) {
    const bad = probe('x');
    out.push({ ...base, key: `field-pattern|${id}`, kind: 'field-pattern', statement: `${q(label)} must match the pattern ${x.pattern}.`, confidence: bad && !bad.valid ? 'medium' : 'low', evidence: [ev('ui-validation', `pattern=${x.pattern}`), ...(bad ? [ev('probe', `"x" -> ${bad.valid ? 'accepted' : 'rejected'}`)] : [])], probe: { field: label, values: bad ? [{ value: 'x', valid: bad.valid }] : [] } });
  }
  if (x.options?.length) out.push({ ...base, key: `field-options|${id}`, kind: 'field-options', statement: `${q(label)} offers exactly: ${x.options.join(', ')}.`, confidence: 'medium', evidence: [ev('ui-structure', `${x.options.length} options`)], probe: { field: label, options: x.options } });
  return out;
}

const POLICY = /\b(must|cannot|can't|only|at least|at most|over|under|free|limit|maximum|minimum|required|not allowed|expire|within)\b/i;

export function inferRules(model: AppModel, ops: ApiOp[]): Hypothesis[] {
  const rules = new Map<string, Hypothesis>();
  const add = (h: Hypothesis) => {
    const prev = rules.get(h.key);
    if (prev) prev.roles = [...new Set([...prev.roles, ...h.roles])].sort();
    else rules.set(h.key, h);
  };
  const ref = (path: string) => `model/app-model.json#/pages/${path}`;
  for (const [path, access] of Object.entries(model.access)) {
    const page = model.pages[path];
    const ok = Object.keys(access).filter((r) => access[r] === 'ok').sort();
    const login = Object.keys(access).filter((r) => access[r] === 'login');
    const forbidden = Object.keys(access).filter((r) => access[r] === 'forbidden').sort();
    const ev = { kind: 'access', ref: `model/app-model.json#/access/${path}`, detail: Object.entries(access).map(([r, a]) => `${r}: ${a}`).join(', ') };
    if (ok.length && page && page.type !== 'error') add({ key: `page-available|${path}`, kind: 'page-available', statement: `The ${q(page.h1 || page.title || path)} page (${path}) is available to ${ok.join(', ')}.`, page: path, roles: ok, confidence: 'high', evidence: [ev] });
    if (ok.length && login.length) add({ key: `access-login|${path}`, kind: 'access-login', statement: `Signing in is required to open ${path}.`, page: path, roles: login, confidence: 'high', evidence: [ev] });
    if (ok.length && forbidden.length) add({ key: `access-role|${path}`, kind: 'access-role', statement: `Only ${ok.filter((r) => r !== 'anonymous').join(', ')} can open ${path}; ${forbidden.join(', ')} ${forbidden.length > 1 ? 'are' : 'is'} denied.`, page: path, roles: forbidden, confidence: 'medium', evidence: [ev] });
  }
  for (const page of Object.values(model.pages)) {
    const roles = Object.entries(model.access[page.path] ?? {}).filter(([, a]) => a === 'ok').map(([r]) => r).sort();
    for (const f of page.forms) for (const x of f.fields) for (const h of fieldRules(page.path, f, x, roles, ref(page.path))) add(h);
    const copy = [...page.dialogs.map((d) => ({ text: d.text, where: `dialog "${d.trigger}"` })), ...page.alerts.map((a) => ({ text: a, where: 'alert' }))];
    for (const c of copy) {
      for (const sentence of c.text.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter((s) => POLICY.test(s) && s.length < 200)) {
        add({ key: `ui-copy|${page.path}|${sentence.toLowerCase()}`, kind: 'ui-copy', statement: `UI states on ${page.path}: ${q(sentence)}`, page: page.path, roles, confidence: 'low', evidence: [{ kind: 'ui-copy', ref: ref(page.path), detail: c.where }] });
      }
    }
  }
  for (const op of ops) {
    const by = Object.entries(op.statuses);
    const okRoles = by.filter(([, s]) => s.some((x) => x < 400)).map(([r]) => r).sort();
    const denied = by.filter(([, s]) => s.every((x) => x === 401 || x === 403)).map(([r]) => r).sort();
    if (okRoles.length && denied.length) add({ key: `api-access|${op.method} ${op.path}`, kind: 'api-access', statement: `${op.method} ${op.path} succeeds for ${okRoles.join(', ')} and is refused for ${denied.join(', ')}.`, page: op.pages[0] ?? '/', roles: denied, confidence: 'medium', evidence: [{ kind: 'api', ref: `model/api-inventory.json#/${op.method} ${op.path}`, detail: by.map(([r, s]) => `${r}: ${s.join('/')}`).join(', ') }] });
  }
  return [...rules.values()].sort((a, b) => a.page.localeCompare(b.page) || a.key.localeCompare(b.key));
}

// ---- Risk map (FR-DIS-10) ----

export interface Risk {
  path: string;
  score: number;
  impact: string[];
  likelihood: number;
  reasons: string[];
}

export function riskMap(model: AppModel): Risk[] {
  const out: Risk[] = [];
  for (const p of Object.values(model.pages)) {
    if (p.type === 'error') continue;
    const fields = p.forms.flatMap((f) => f.fields);
    const text = `${p.path} ${p.title} ${p.h1} ${p.forms.map((f) => f.submit).join(' ')} ${p.denied.join(' ')} ${fields.map((f) => f.label).join(' ')}`.toLowerCase();
    const impact: string[] = [];
    const reasons: string[] = [];
    if (p.type === 'login' || /log ?in|sign ?in|password|account/.test(text)) { impact.push('authentication'); reasons.push('sign-in or account controls'); }
    if (/pay|checkout|card|billing|invoice|price|order/.test(text)) { impact.push('payment'); reasons.push('payment or order terms'); }
    // Signing out ends a session but changes no data, so it does not count as a destructive action here.
    const destructive = p.denied.filter((d) => !/log ?out|sign ?out/i.test(d));
    const writes = p.api.filter((a) => /^(POST|PUT|PATCH|DELETE) /.test(a)).length;
    if (p.forms.length || writes || destructive.length) { impact.push('data-change'); reasons.push(`${p.forms.length} form(s), ${writes} write call(s), ${destructive.length} destructive action(s)`); }
    if (fields.some((f) => /email|phone|address|name|birth|card/i.test(`${f.label} ${f.name} ${f.type}`))) { impact.push('personal-data'); reasons.push('personal data fields'); }
    const access = Object.values(model.access[p.path] ?? {});
    if (access.includes('forbidden')) { impact.push('authorization'); reasons.push('role-restricted'); }
    const weight: Record<string, number> = { authentication: 3, payment: 3, authorization: 3, 'personal-data': 2, 'data-change': 2 };
    const imp = impact.reduce((n, i) => n + weight[i]!, 1);
    const likelihood = 1 + Math.min(4, fields.length / 3 + p.api.length / 2 + p.dialogs.length + p.tabs.length / 2);
    out.push({ path: p.path, score: Math.round(imp * likelihood * 10) / 10, impact, likelihood: Math.round(likelihood * 10) / 10, reasons });
  }
  return out.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
}
