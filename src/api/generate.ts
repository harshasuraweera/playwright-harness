import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { CASE_SCHEMA_VERSION, type Case, casePath, loadCases, serializeCase, sourceHash } from '../cases/schema.ts';
import { loadAppConfig } from '../config/load.ts';
import { json, writeIfChanged } from '../core/fsutil.ts';
import type { PrimitiveResult } from '../core/result.ts';
import { answer, blocked } from '../core/needs.ts';
import { type ApiSpec, type Json, type Operation, parseSpec, readSpecSource } from './spec.ts';

// Deterministic API case generation from an OpenAPI description. Each case is a canonical case with
// scope "api" and a machine-readable request/expectation under data.api; "qeh render" turns it into code.

export interface ApiStep {
  operation: string;
  method: string;
  path: string; // with {param} placeholders
  role?: string; // session; undefined = anonymous
  auth?: 'invalid'; // send invalid credentials instead of a session
  pathParams?: Record<string, unknown>; // values, or "$var" to use a saved value
  query?: Record<string, unknown>;
  body?: unknown;
  rawBody?: string;
  contentType?: string;
  save?: Record<string, string>; // var -> response property
  expectStatus: number[];
  schema?: Json;
}

export interface ApiCaseData {
  route?: string;
  api: { kind: string; server: string; security?: { in: string; name: string; scheme?: string }; steps: ApiStep[]; cleanup: ApiStep[] };
}

const KIND_TEXT: Record<string, string> = {
  happy: 'succeeds with a valid request', 'missing-field': 'rejects a request missing', 'wrong-type': 'rejects a wrong type for', boundary: 'rejects an out-of-range value for',
  oversize: 'rejects an oversize payload', 'content-type': 'rejects an unsupported content type', 'bad-param': 'rejects an invalid parameter', 'not-found': 'reports an unknown resource for', 'no-auth': 'refuses an anonymous request',
  'bad-auth': 'refuses invalid credentials', 'wrong-role': 'refuses a role without access', flow: 'supports create, delete and repeat delete', 'cross-user': 'hides one user\'s object from another user',
};

export function example(schema: Json | undefined, depth = 0): unknown {
  if (!schema || depth > 6) return null;
  if (schema.example !== undefined) return schema.example;
  if (schema.default !== undefined) return schema.default;
  if (schema.enum?.length) return schema.enum[0];
  if (schema.allOf) return Object.assign({}, ...schema.allOf.map((s: Json) => example(s, depth + 1)));
  if (schema.oneOf || schema.anyOf) return example((schema.oneOf ?? schema.anyOf)[0], depth + 1);
  switch (schema.type) {
    case 'integer': return Math.max(schema.minimum ?? 1, 1);
    case 'number': return Math.max(schema.minimum ?? 1, 1);
    case 'boolean': return true;
    case 'array': return [example(schema.items, depth + 1)];
    case 'string':
      if (schema.format === 'email') return 'qeh@example.test';
      if (schema.format === 'date-time') return '2026-01-15T10:00:00Z';
      if (schema.format === 'date') return '2026-01-15';
      if (schema.format === 'uuid') return '00000000-0000-4000-8000-000000000000';
      return 'qeh-synthetic'.slice(0, schema.maxLength ?? 13).padEnd(schema.minLength ?? 0, 'x');
    default:
      if (schema.properties || schema.type === 'object') {
        const req: string[] = schema.required ?? Object.keys(schema.properties ?? {});
        return Object.fromEntries(req.filter((k) => schema.properties?.[k]).map((k) => [k, example(schema.properties[k], depth + 1)]));
      }
      return null;
  }
}

function wrongTypeValue(schema: Json): unknown {
  switch (schema?.type) {
    case 'integer': case 'number': return 'not-a-number';
    case 'string': return 12345;
    case 'boolean': return 'maybe';
    case 'array': return { not: 'an array' };
    case 'object': return 'not-an-object';
    default: return null;
  }
}

const codes = (op: Operation) => Object.keys(op.responses).filter((c) => /^\d{3}$/.test(c)).map(Number).sort((a, b) => a - b);
const success = (op: Operation) => codes(op).find((c) => c >= 200 && c < 300) ?? 200;
// Declared client errors when the spec lists them, otherwise any 4xx; 5xx never passes.
const ANY_4XX = Array.from({ length: 100 }, (_, i) => 400 + i);
const clientErrors = (op: Operation, prefer: number[]) => {
  const declared = codes(op).filter((c) => c >= 400 && c < 500);
  const hit = prefer.filter((c) => declared.includes(c));
  return hit.length ? hit : ANY_4XX;
};
const schemaFor = (op: Operation, code: number) => op.responses[String(code)]?.schema;

function upper(s: string): string {
  return s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '');
}

export function generateApiCases(spec: ApiSpec, roles: string[], specRef: string): Case[] {
  const cases: Case[] = [];
  const scheme = Object.values<Json>(spec.security)[0];
  const security = scheme ? { in: scheme.in ?? (scheme.type === 'http' ? 'header' : 'header'), name: scheme.name ?? 'Authorization', ...(scheme.scheme ? { scheme: scheme.scheme } : {}) } : undefined;
  const roleFor = (op: Operation) => (op.secured ? op.roles?.find((r) => roles.includes(r)) ?? roles[0] : undefined);

  // A path parameter with no example is produced by a create operation whose response carries it.
  const producer = (param: string): Operation | undefined =>
    spec.operations.find((o) => o.method === 'POST' && Object.entries(o.responses).some(([c, r]) => c.startsWith('2') && r.schema?.properties?.[param]));
  const paramValue = (p: Json) => p.example ?? p.schema?.example ?? (p.schema?.enum?.[0] ?? undefined);

  const prepare = (op: Operation, role: string | undefined): { setup: ApiStep[]; cleanup: ApiStep[]; pathParams: Record<string, unknown> } | undefined => {
    const setup: ApiStep[] = [];
    const cleanup: ApiStep[] = [];
    const pathParams: Record<string, unknown> = {};
    for (const p of op.parameters.filter((x) => x.in === 'path')) {
      const v = paramValue(p);
      if (v !== undefined) { pathParams[p.name] = v; continue; }
      // Producers: a create call returning the parameter by name, or a create on the parent collection
      // (POST /store/order for /store/order/{orderId}) returning "id" or taking the value in its body.
      const parent = op.path.slice(0, op.path.indexOf(`/{${p.name}}`)) || '/';
      const onParent = spec.operations.find((o) => o.method === 'POST' && o.path === parent);
      const prod = producer(p.name) ?? onParent;
      if (!prod) return undefined; // cannot build a valid request
      const prodBody = example(prod.requestBody?.schema);
      const returns = Object.entries(prod.responses).find(([c]) => c.startsWith('2'))?.[1]?.schema?.properties ?? {};
      const fromBody = prodBody && typeof prodBody === 'object' && !Array.isArray(prodBody) ? (prodBody as Json)[p.name] : undefined;
      if (returns[p.name] || (!fromBody && returns.id)) {
        setup.push({ operation: prod.id, method: prod.method, path: prod.path, role: roleFor(prod) ?? role, ...(prodBody !== null && prodBody !== undefined ? { body: prodBody } : {}), save: { [p.name]: returns[p.name] ? p.name : 'id' }, expectStatus: [success(prod)] });
        pathParams[p.name] = `$${p.name}`;
      } else if (fromBody !== undefined) {
        setup.push({ operation: prod.id, method: prod.method, path: prod.path, role: roleFor(prod) ?? role, body: prodBody, expectStatus: [success(prod)] });
        pathParams[p.name] = fromBody;
      } else return undefined;
      const del = spec.operations.find((o) => o.method === 'DELETE' && o.path.includes(`{${p.name}}`));
      if (del && del !== op) cleanup.push({ operation: del.id, method: 'DELETE', path: del.path, role: roleFor(del) ?? role, pathParams: { [p.name]: pathParams[p.name] }, expectStatus: [] });
    }
    return { setup, cleanup, pathParams };
  };

  for (const op of spec.operations) {
    const role = roleFor(op);
    const prep = prepare(op, role);
    const base = (kind: string, suffix: string, steps: ApiStep[], cleanup: ApiStep[], status: Case['status'] = 'imported', detail = ''): void => {
      const id = `TC-API-${upper(op.id)}-${upper(kind)}${suffix ? `-${upper(suffix)}` : ''}`;
      const main = steps[steps.length - 1]!;
      const c: Case = {
        schemaVersion: CASE_SCHEMA_VERSION,
        id,
        title: `${op.method} ${op.path} ${KIND_TEXT[kind]}${detail ? ` ${detail}` : ''}`,
        source: { kind: 'openapi', ref: `${op.id}#${kind}${suffix ? `:${suffix}` : ''}`, file: specRef },
        section: [op.tag],
        scope: 'api',
        priority: kind === 'happy' || kind.includes('auth') || kind === 'wrong-role' ? 'high' : 'medium',
        tags: ['api', kind],
        preconditions: steps.slice(0, -1).map((s) => `${s.method} ${s.path} as ${s.role ?? 'anonymous'} saves ${Object.keys(s.save ?? {}).join(', ') || 'nothing'}`),
        data: { api: { kind, server: spec.server, ...(security ? { security } : {}), steps, cleanup } } satisfies ApiCaseData as Record<string, unknown>,
        steps: [{ action: `Send ${main.method} ${main.path}${main.role ? ` as ${main.role}` : main.auth ? ' with invalid credentials' : ' anonymously'}${detail ? ` (${detail})` : ''}`, expected: `The response status is ${main.expectStatus.length > 5 ? '4xx' : main.expectStatus.join(' or ')}${main.schema ? ' and the body matches the response schema' : ''}` }],
        technique: kind === 'boundary' ? 'boundary' : kind === 'happy' || kind === 'flow' ? 'state-transition' : kind.includes('auth') || kind === 'wrong-role' || kind === 'cross-user' ? 'decision-table' : 'equivalence',
        rules: [],
        refs: [],
        status,
        extra: {},
        sourceHash: '',
      };
      c.sourceHash = sourceHash(c);
      cases.push(c);
    };
    if (!prep) continue; // reported as uncovered in the coverage report
    const { setup, cleanup, pathParams } = prep;
    const body = op.requestBody ? example(op.requestBody.schema) : undefined;
    // Query parameters that are required or have an example/default are always sent.
    const queryParams = op.parameters.filter((x) => x.in === 'query');
    const query = Object.fromEntries(queryParams.map((p) => [p.name, p.example ?? example(p.schema)]).filter(([n, v], i) => v !== null && v !== undefined && (queryParams[i]!.required || queryParams[i]!.example !== undefined || queryParams[i]!.schema?.default !== undefined || queryParams[i]!.schema?.enum) && n));
    const call = (over: Partial<ApiStep>): ApiStep => ({ operation: op.id, method: op.method, path: op.path, ...(role ? { role } : {}), ...(Object.keys(pathParams).length ? { pathParams } : {}), ...(Object.keys(query).length ? { query } : {}), ...(body !== undefined && body !== null ? { body } : {}), expectStatus: [success(op)], ...over });

    // FR-API-02: happy path with schema validation.
    const okSchema = schemaFor(op, success(op));
    base('happy', '', [...setup, call({ ...(okSchema ? { schema: okSchema } : {}) })], op.method === 'DELETE' ? [] : cleanup);

    // FR-API-03: negative tests.
    const bodySchema = op.requestBody?.schema;
    if (bodySchema?.properties && body && typeof body === 'object') {
      for (const field of (bodySchema.required ?? []) as string[]) {
        const { [field]: _drop, ...rest } = body as Json;
        base('missing-field', field, [...setup, call({ body: rest, expectStatus: clientErrors(op, [400, 422]) })], cleanup, 'imported', `"${field}"`);
      }
      const first = (bodySchema.required ?? Object.keys(bodySchema.properties))[0];
      if (first) base('wrong-type', first, [...setup, call({ body: { ...(body as Json), [first]: wrongTypeValue(bodySchema.properties[first]) }, expectStatus: clientErrors(op, [400, 422]) })], cleanup, 'imported', `"${first}"`);
      for (const [k, s] of Object.entries<Json>(bodySchema.properties)) {
        if (s.minimum !== undefined) base('boundary', `${k}-below`, [...setup, call({ body: { ...(body as Json), [k]: s.minimum - 1 }, expectStatus: clientErrors(op, [400, 422]) })], cleanup, 'imported', `"${k}" = ${s.minimum - 1}`);
        if (s.maximum !== undefined) base('boundary', `${k}-above`, [...setup, call({ body: { ...(body as Json), [k]: s.maximum + 1 }, expectStatus: clientErrors(op, [400, 422]) })], cleanup, 'imported', `"${k}" = ${s.maximum + 1}`);
        if (s.maxLength !== undefined) base('boundary', `${k}-length`, [...setup, call({ body: { ...(body as Json), [k]: `$pad:${s.maxLength + 1}` }, expectStatus: clientErrors(op, [400, 422]) })], cleanup, 'imported', `"${k}" longer than ${s.maxLength}`);
      }
    }
    if (op.requestBody && /json/.test(op.requestBody.contentType)) {
      if (bodySchema?.type === 'array') base('wrong-type', 'body', [...setup, call({ body: { not: 'an array' }, expectStatus: clientErrors(op, [400, 422]) })], cleanup, 'imported', 'body');
      // "$pad:<n>" expands to n characters at run time, so the case file stays small.
      const padded = body && typeof body === 'object' && !Array.isArray(body) ? { ...(body as Json), qehPadding: '$pad:1100000' } : ['$pad:1100000'];
      base('oversize', '', [...setup, call({ body: padded, expectStatus: clientErrors(op, [413, 400]) })], cleanup);
      base('content-type', '', [...setup, call({ body: undefined, rawBody: 'qeh plain text', contentType: 'text/plain', expectStatus: clientErrors(op, [415, 400]) })], cleanup);
    }
    for (const p of op.parameters.filter((x) => x.in === 'path')) {
      if (['integer', 'number'].includes(p.schema?.type)) base('bad-param', p.name, [...setup, call({ pathParams: { ...pathParams, [p.name]: 'not-a-number' }, expectStatus: clientErrors(op, [400, 404, 422]) })], cleanup, 'imported', `"${p.name}" = not-a-number`);
      else base('not-found', p.name, [...setup, call({ pathParams: { ...pathParams, [p.name]: 'qeh-does-not-exist' }, expectStatus: clientErrors(op, [404, 400]) })], cleanup, 'imported', `"${p.name}" unknown`);
    }
    for (const p of queryParams) {
      if (p.schema?.enum) base('bad-param', p.name, [...setup, call({ query: { ...query, [p.name]: 'qeh-not-in-enum' }, expectStatus: clientErrors(op, [400, 422]) })], cleanup, 'imported', `"${p.name}" outside its enum`);
      if (p.required) {
        const { [p.name]: _q, ...rest } = query;
        base('missing-field', `query-${p.name}`, [...setup, call({ query: rest, expectStatus: clientErrors(op, [400, 422]) })], cleanup, 'imported', `query "${p.name}"`);
      }
    }

    // FR-API-04: authentication and authorisation matrix.
    if (op.secured) {
      const { role: _r, ...anon } = call({});
      base('no-auth', '', [...setup, { ...anon, expectStatus: clientErrors(op, [401]) }], cleanup);
      base('bad-auth', '', [...setup, { ...anon, auth: 'invalid', expectStatus: clientErrors(op, [401]) }], cleanup);
      const outsider = op.roles ? roles.find((r) => !op.roles!.includes(r)) : undefined;
      if (outsider) base('wrong-role', outsider, [...setup, call({ role: outsider, expectStatus: clientErrors(op, [403]) })], cleanup, 'imported', `as ${outsider}`);
      // Cross-user object access needs to know objects are owner-scoped; a person confirms (status proposed).
      const other = roles.find((r) => r !== role && (!op.roles || op.roles.includes(r)));
      if (setup.length && other && ['GET', 'PUT', 'PATCH', 'DELETE'].includes(op.method)) base('cross-user', other, [...setup, call({ role: other, expectStatus: clientErrors(op, [403, 404]) })], cleanup, 'proposed', `object of ${role} read by ${other}`);
    }

    // FR-API-05: stateful flow for create operations that have a matching delete.
    if (op.method === 'POST') {
      for (const del of spec.operations.filter((o) => o.method === 'DELETE')) {
        const param = [...del.path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).find((n) => schemaFor(op, success(op))?.properties?.[n]);
        if (!param) continue;
        const create = call({ save: { [param]: param } });
        const remove: ApiStep = { operation: del.id, method: 'DELETE', path: del.path, ...(roleFor(del) ? { role: roleFor(del)! } : {}), pathParams: { [param]: `$${param}` }, expectStatus: [success(del)] };
        base('flow', del.id, [create, remove, { ...remove, expectStatus: clientErrors(del, [404]) }], [], 'imported', `with ${del.id}`);
      }
    }
  }
  return cases;
}

export interface ApiCoverage {
  operations: { id: string; method: string; path: string; happy: boolean; negative: boolean | null; auth: boolean | null; statusesDeclared: number[]; statusesTargeted: number[]; params: string[]; paramsCovered: string[]; note?: string }[];
  totals: { operations: number; withHappy: number; needingNegative: number; withNegative: number; statusesDeclared: number; statusesTargeted: number };
}

export function coverage(spec: ApiSpec, cases: Case[]): ApiCoverage {
  const ops = spec.operations.map((op) => {
    const mine = cases.filter((c) => c.source.ref.startsWith(`${op.id}#`) && c.status !== 'removed');
    const kinds = new Set(mine.map((c) => c.source.ref.split('#')[1]!.split(':')[0]!));
    const mains = mine.map((c) => (c.data as unknown as ApiCaseData).api.steps.filter((s) => s.operation === op.id).at(-1)!).filter(Boolean);
    const declared = codes(op);
    const targeted = [...new Set(mains.flatMap((s) => (s.expectStatus.length > 5 ? [] : s.expectStatus)).filter((c) => declared.includes(c)))].sort((a, b) => a - b);
    const params = [...op.parameters.map((p) => `${p.in}:${p.name}`), ...Object.keys(op.requestBody?.schema?.properties ?? {}).map((k) => `body:${k}`)].sort();
    const used = new Set<string>();
    for (const s of mains) {
      for (const k of Object.keys(s.pathParams ?? {})) used.add(`path:${k}`);
      for (const k of Object.keys(s.query ?? {})) used.add(`query:${k}`);
      if (s.body && typeof s.body === 'object') for (const k of Object.keys(s.body)) used.add(`body:${k}`);
    }
    const hasInputs = !!op.requestBody || op.parameters.length > 0;
    const negative = hasInputs ? [...kinds].some((k) => ['missing-field', 'wrong-type', 'boundary', 'oversize', 'content-type', 'bad-param', 'not-found'].includes(k)) : null;
    return {
      id: op.id, method: op.method, path: op.path, happy: kinds.has('happy'), negative,
      auth: op.secured ? kinds.has('no-auth') && kinds.has('bad-auth') : null,
      statusesDeclared: declared, statusesTargeted: targeted, params, paramsCovered: params.filter((p) => used.has(p)),
      ...(!mine.length
        ? { note: 'no valid request could be built (path parameter without example or producing operation)' }
        : negative === false
          ? { note: 'the contract defines no invalid input (only optional, unconstrained parameters); add a negative case by hand if one matters' }
          : {}),
    };
  });
  return {
    operations: ops,
    totals: {
      operations: ops.length,
      withHappy: ops.filter((o) => o.happy).length,
      needingNegative: ops.filter((o) => o.negative !== null).length,
      withNegative: ops.filter((o) => o.negative).length,
      statusesDeclared: ops.reduce((n, o) => n + o.statusesDeclared.length, 0),
      statusesTargeted: ops.reduce((n, o) => n + o.statusesTargeted.length, 0),
    },
  };
}

export async function planFromSpec(root: string, app: string, specRef?: string): Promise<PrimitiveResult> {
  const cfg = await loadAppConfig(root, app);
  const appDir = join(root, 'apps', app);
  const inferred = 'model/inferred-openapi.yaml';
  if (!specRef && !cfg.inputs.api?.openapi && !existsSync(join(appDir, inferred))) {
    const b = blocked('plan', [{ id: 'input:openapi', kind: 'input', question: 'Path or URL of the OpenAPI/Swagger spec', hint: 'or set inputs.api.openapi in app.config.ts, or run qeh discover to infer one' }]);
    if (b) return b;
  }
  const ref = specRef ?? cfg.inputs.api?.openapi ?? answer('input:openapi') ?? inferred;
  const spec = parseSpec(await readSpecSource(ref, appDir));
  const roles = cfg.scopes.api.roles ?? Object.keys(cfg.roles);
  const generated = generateApiCases(spec, roles, ref);
  const existing = loadCases(join(appDir, 'cases'), 'api').cases;
  const byId = new Map(existing.map((f) => [f.case.id, f]));
  const written: string[] = [];
  for (const c of generated) {
    const prev = byId.get(c.id);
    // A person's decision on a proposed case (approve or reject) survives regeneration.
    const status = prev && prev.case.sourceHash === c.sourceHash ? prev.case.status : c.status;
    if (writeIfChanged(join(appDir, 'cases', casePath(c, 'api')), serializeCase({ ...c, status }))) written.push(c.id);
  }
  const ids = new Set(generated.map((c) => c.id));
  for (const f of existing) if (!ids.has(f.case.id) && f.case.status !== 'removed' && f.case.source.kind === 'openapi') {
    writeIfChanged(join(appDir, 'cases', f.path), serializeCase({ ...f.case, status: 'removed' }));
    written.push(`${f.case.id} (removed)`);
  }
  const current = loadCases(join(appDir, 'cases'), 'api').cases.map((f) => f.case);
  const waiting = current.filter((c) => c.status === 'proposed' && c.source.kind === 'openapi').length;
  const cov = coverage(spec, current);
  writeIfChanged(join(appDir, 'model', 'api-coverage.json'), json(cov));
  const t = cov.totals;
  writeIfChanged(join(appDir, 'model', 'api-coverage.md'), [
    `# API coverage: ${spec.title}`, '',
    `Operations: ${t.withHappy}/${t.operations} with a happy-path test and schema validation; ${t.withNegative}/${t.needingNegative} with a negative test where the operation takes a body or parameters; declared status codes targeted: ${t.statusesTargeted}/${t.statusesDeclared}.`, '',
    '| Operation | Happy | Negative | Auth | Statuses targeted / declared | Parameters covered |', '| --- | --- | --- | --- | --- | --- |',
    ...cov.operations.map((o) => `| \`${o.method} ${o.path}\` (${o.id}) | ${o.happy ? 'yes' : 'no'} | ${o.negative === null ? 'n/a' : o.negative ? 'yes' : 'no'} | ${o.auth === null ? 'n/a' : o.auth ? 'yes' : 'no'} | ${o.statusesTargeted.join(', ') || '-'} / ${o.statusesDeclared.join(', ')} | ${o.paramsCovered.length}/${o.params.length} |${o.note ? ` ${o.note}` : ''}`), '',
  ].join('\n'));
  const full = t.withHappy === t.operations && t.withNegative === t.needingNegative;
  return {
    primitive: 'plan --from-spec',
    status: full ? 'ok' : 'warn',
    data: { spec: ref, cases: generated.length, written: written.length, coverage: t },
    checks: [
      { id: 'operations', status: t.withHappy === t.operations ? 'ok' : 'warn', message: `${t.withHappy}/${t.operations} operations with happy path and schema validation` },
      { id: 'negative', status: t.withNegative === t.needingNegative ? 'ok' : 'warn', message: `${t.withNegative}/${t.needingNegative} operations with inputs have negative tests` },
      { id: 'proposed', status: waiting ? 'warn' : 'ok', message: `${waiting} cross-user case(s) wait for a person to confirm objects are owner-scoped` },
    ],
    artifacts: [`apps/${app}/model/api-coverage.md`],
  };
}
