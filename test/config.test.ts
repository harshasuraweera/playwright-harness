import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConfigError, merge, resolveAppConfig } from '../src/config/load.ts';

const app = {
  name: 'shop',
  environments: {
    staging: { baseUrl: 'https://staging.shop.example', class: 'non-prod' as const, mutable: true },
    prod: { baseUrl: 'https://shop.example', class: 'production' as const },
  },
  roles: { customer: { username: 'env:SHOP_USER', password: 'env:SHOP_PASS' } },
};

test('merge: later layers win and arrays are replaced', () => {
  assert.deepEqual(merge({ a: { b: 1, c: [1, 2] } }, { a: { c: [3] } }), { a: { b: 1, c: [3] } });
});

test('precedence: defaults < workspace < app < overrides', () => {
  const cfg = resolveAppConfig({ defaults: { style: 'gherkin', kb: { maxAgeDays: 7, strict: true } } }, { ...app, kb: { strict: false } }, { env: 'prod' });
  assert.equal(cfg.style, 'gherkin');
  assert.equal(cfg.kb.maxAgeDays, 7);
  assert.equal(cfg.kb.strict, false);
  assert.equal(cfg.defaultEnvironment, 'prod');
  assert.equal(cfg.environments.prod!.mutable, false);
  assert.equal(cfg.environments.prod!.rateLimitPerSecond, 5);
  assert.equal(resolveAppConfig({}, app, { style: 'both' }).style, 'both');
});

test('rejects literal secrets with a plain-language message', () => {
  const bad = { ...app, roles: { customer: { username: 'env:SHOP_USER', password: 'hunter2' } } };
  assert.throws(() => resolveAppConfig({}, bad), (e: Error) => e instanceof ConfigError && /secret reference/.test(e.message));
});

test('rejects a mutable production environment', () => {
  const bad = { ...app, environments: { prod: { baseUrl: 'https://shop.example', class: 'production' as const, mutable: true } } };
  assert.throws(() => resolveAppConfig({}, bad), /never be mutable/);
});

test('rejects unknown keys and unknown default environment', () => {
  assert.throws(() => resolveAppConfig({}, { ...app, scopes: { functionl: {} } } as never), /functionl/);
  assert.throws(() => resolveAppConfig({}, app, { env: 'qa' }), /"qa" is not one of the environments/);
});
