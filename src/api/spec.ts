import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import YAML from 'yaml';

// Loads OpenAPI 3.x or Swagger 2 (file or URL), converts Swagger 2 to the 3.x shape the generator reads,
// and resolves local $refs (FR-API-01). Remote $refs are not followed.

export type Json = Record<string, any>;

export interface Operation {
  id: string;
  method: string;
  path: string;
  tag: string;
  parameters: Json[];
  requestBody?: { required: boolean; contentType: string; schema: Json };
  responses: Record<string, { schema?: Json; contentType?: string }>;
  secured: boolean;
  roles?: string[];
}

export interface ApiSpec {
  title: string;
  server: string;
  security: Json; // securitySchemes
  operations: Operation[];
}

function swagger2(doc: Json): Json {
  const fix = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(fix);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === '$ref' && typeof x === 'string' ? x.replace('#/definitions/', '#/components/schemas/') : fix(x)]));
    return v;
  };
  const d = fix(doc) as Json;
  const paths: Json = {};
  for (const [p, item] of Object.entries<Json>(d.paths ?? {})) {
    paths[p] = {};
    for (const [m, op] of Object.entries<Json>(item)) {
      if (m === 'parameters') { paths[p].parameters = item.parameters.filter((x: Json) => x.in !== 'body'); continue; }
      const body = (op.parameters ?? []).find((x: Json) => x.in === 'body');
      const consumes = op.consumes?.[0] ?? d.consumes?.[0] ?? 'application/json';
      const produces = op.produces?.[0] ?? d.produces?.[0] ?? 'application/json';
      paths[p][m] = {
        ...op,
        parameters: (op.parameters ?? []).filter((x: Json) => x.in !== 'body' && x.in !== 'formData').map((x: Json) => ({ ...x, schema: x.schema ?? { type: x.type, ...(x.format ? { format: x.format } : {}), ...(x.enum ? { enum: x.enum } : {}) } })),
        ...(body ? { requestBody: { required: !!body.required, content: { [consumes]: { schema: body.schema } } } } : {}),
        responses: Object.fromEntries(Object.entries<Json>(op.responses ?? {}).map(([c, r]) => [c, { description: r.description, ...(r.schema ? { content: { [produces]: { schema: r.schema } } } : {}) }])),
      };
    }
  }
  const scheme = d.schemes?.[0] ?? 'https';
  return {
    openapi: '3.0.3',
    info: d.info,
    servers: [{ url: d.host ? `${scheme}://${d.host}${d.basePath ?? ''}` : d.basePath ?? '/' }],
    security: d.security,
    components: { schemas: d.definitions ?? {}, securitySchemes: d.securityDefinitions ?? {} },
    paths,
  };
}

export function deref(doc: Json, node: unknown, seen: string[] = []): any {
  if (Array.isArray(node)) return node.map((x) => deref(doc, x, seen));
  if (!node || typeof node !== 'object') return node;
  const ref = (node as Json).$ref;
  if (typeof ref === 'string') {
    if (!ref.startsWith('#/')) throw new Error(`remote $ref not supported: ${ref}`);
    if (seen.includes(ref)) return {}; // recursive schema: stop expanding
    const target = ref.slice(2).split('/').reduce<any>((o, k) => o?.[k.replace(/~1/g, '/').replace(/~0/g, '~')], doc);
    if (target === undefined) throw new Error(`unresolved $ref ${ref}`);
    return deref(doc, target, [...seen, ref]);
  }
  return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, deref(doc, v, seen)]));
}

export async function readSpecSource(ref: string, appDir: string): Promise<string> {
  if (/^https?:\/\//.test(ref)) {
    const res = await fetch(ref, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`${ref} returned ${res.status}`);
    return res.text();
  }
  const file = isAbsolute(ref) ? ref : existsSync(join(appDir, ref)) ? join(appDir, ref) : join(appDir, 'inputs', ref);
  if (!existsSync(file)) throw new Error(`spec not found: ${ref}`);
  return readFileSync(file, 'utf8');
}

const METHODS = ['get', 'post', 'put', 'patch', 'delete'];

export function parseSpec(text: string): ApiSpec {
  let doc: Json = YAML.parse(text);
  if (doc?.swagger === '2.0') doc = swagger2(doc);
  if (!doc?.openapi?.startsWith('3.')) throw new Error('not an OpenAPI 3.x or Swagger 2.0 document');
  const ops: Operation[] = [];
  const globalSecurity = (doc.security ?? []).length > 0;
  for (const [path, rawItem] of Object.entries<Json>(doc.paths ?? {}).sort(([a], [b]) => a.localeCompare(b))) {
    const item = deref(doc, rawItem);
    for (const method of METHODS) {
      const op = item[method];
      if (!op) continue;
      const params = [...(item.parameters ?? []), ...(op.parameters ?? [])];
      const bodyContent = op.requestBody?.content ?? {};
      const bodyType = Object.keys(bodyContent).find((t) => /json/.test(t)) ?? Object.keys(bodyContent)[0];
      const responses: Operation['responses'] = {};
      for (const [code, r] of Object.entries<Json>(op.responses ?? {})) {
        const ct = Object.keys(r.content ?? {}).find((t) => /json/.test(t)) ?? Object.keys(r.content ?? {})[0];
        responses[code] = ct ? { contentType: ct, ...(r.content[ct].schema ? { schema: r.content[ct].schema } : {}) } : {};
      }
      ops.push({
        id: op.operationId ?? `${method}${path.replace(/[^A-Za-z0-9]+(\w)?/g, (_m: string, c?: string) => (c ? c.toUpperCase() : ''))}`,
        method: method.toUpperCase(),
        path,
        tag: op.tags?.[0] ?? 'default',
        parameters: params,
        ...(bodyType ? { requestBody: { required: !!op.requestBody.required, contentType: bodyType, schema: bodyContent[bodyType].schema ?? {} } } : {}),
        responses,
        secured: op.security ? op.security.length > 0 : globalSecurity,
        ...(op['x-qeh-roles'] ? { roles: op['x-qeh-roles'] } : {}),
      });
    }
  }
  return { title: doc.info?.title ?? 'API', server: doc.servers?.[0]?.url ?? '/', security: deref(doc, doc.components?.securitySchemes ?? {}), operations: ops };
}
