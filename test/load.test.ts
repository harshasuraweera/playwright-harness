import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveAppConfig } from '../src/config/load.ts';
import { containerUrl } from '../src/core/container.ts';
import type { ScopeContext } from '../src/scopes/common.ts';
import { k6Findings, k6Script, loadPlan } from '../src/scopes/load.ts';

function ctx(envClass: 'local' | 'non-prod' | 'production', over: Record<string, unknown> = {}): ScopeContext {
  const cfg = resolveAppConfig({}, {
    name: 'shop',
    environments: { e: { baseUrl: 'https://shop.example/', class: envClass } },
    scopes: { load: { enabled: true, vus: 200, duration: '30m', ...over } },
  });
  const model = {
    access: { '/': { anonymous: 'ok', customer: 'ok' }, '/admin': { anonymous: 'login', customer: 'forbidden', admin: 'ok' }, '/products/{id}': { anonymous: 'ok' } },
    pages: { '/': { sample: '/' }, '/admin': { sample: '/admin' }, '/products/{id}': { sample: '/products/1' } },
  } as never;
  return { root: '.', app: 'shop', appDir: '.', cfg, envName: 'e', env: cfg.environments.e!, runId: 'r', scopeDir: () => '.', pages: [], model };
}

test('load is refused in production and capped outside local environments (section 14)', () => {
  assert.deepEqual(loadPlan(ctx('production')), { refused: 'heavy load is refused in production-class environments' });
  const nonProd = loadPlan(ctx('non-prod'));
  assert.ok(!('refused' in nonProd));
  if (!('refused' in nonProd)) {
    assert.equal(nonProd.vus, 50);
    assert.equal(nonProd.duration, '10m');
    assert.equal(nonProd.notes.length, 2);
    assert.deepEqual(nonProd.targets, ['/', '/products/1'], 'only what the anonymous identity may open');
  }
  const local = loadPlan(ctx('local'));
  assert.ok(!('refused' in local) && local.vus === 200 && local.duration === '30m');
  assert.match((loadPlan(ctx('local', { targets: ['https://elsewhere.example/x'] })) as { refused: string }).refused, /outside the allowlist/);
});

test('the k6 script is deterministic and carries overall and per-endpoint thresholds', () => {
  const plan = { vus: 5, duration: '20s', rampUp: '5s', targets: ['/', '/api/products'], notes: [] };
  const a = k6Script(plan, 800, 0.01);
  assert.equal(a, k6Script(plan, 800, 0.01));
  assert.match(a, /"http_req_duration":\["p\(95\)<800"\]/);
  assert.match(a, /"http_req_failed":\["rate<0.01"\]/);
  assert.match(a, /"http_req_duration\{name:\/api\/products\}":\["p\(95\)<800"\]/);
  assert.match(a, /export function handleSummary/);
});

test('k6 summaries become findings, separating generator limits from target limits', () => {
  const summary = { metrics: {
    http_req_duration: { values: { 'p(95)': 1200, avg: 600, max: 3000 } },
    'http_req_duration{name:/cart}': { values: { 'p(95)': 2500 } },
    'http_req_duration{name:/}': { values: { 'p(95)': 100 } },
    http_req_failed: { values: { rate: 0.05 } },
    http_reqs: { values: { count: 1000, rate: 33.3 } },
    dropped_iterations: { values: { count: 12 } },
  } };
  const { findings, metrics } = k6Findings(summary, 800, 0.01);
  assert.deepEqual(findings.map((f) => `${f.id}:${f.severity}`), ['load:p95:high', 'load:errors:high', 'load:p95:/cart:medium', 'load:generator:low']);
  assert.deepEqual(metrics, { p95: 1200, avg: 600, max: 3000, errorRate: 0.05, requests: 1000, rps: 33.3 });
});

test('containers reach a local target as host.docker.internal; only Linux needs the host-gateway mapping', () => {
  assert.deepEqual(containerUrl('http://127.0.0.1:4310/', 'win32'), { url: 'http://host.docker.internal:4310/', args: [] });
  assert.deepEqual(containerUrl('http://localhost:4310/', 'linux'), { url: 'http://host.docker.internal:4310/', args: ['--add-host=host.docker.internal:host-gateway'] });
  assert.deepEqual(containerUrl('https://staging.shop.example/', 'linux'), { url: 'https://staging.shop.example/', args: [] });
});
