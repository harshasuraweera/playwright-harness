import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { resolveAppConfig } from '../src/config/load.ts';
import { acceptIntoBaseline } from '../src/scopes/accessibility.ts';
import { auditPages, counts, median, type ScopeContext, verdictFrom } from '../src/scopes/common.ts';
import { checkScopeFile, cookieChecks, headerFindings } from '../src/scopes/security.ts';
import { workspace } from './helpers.ts';

const cfg = resolveAppConfig({}, {
  name: 'shop',
  environments: { staging: { baseUrl: 'https://staging.shop.example/', class: 'non-prod' }, prod: { baseUrl: 'https://shop.example/', class: 'production' } },
  roles: { customer: { username: 'env:U', password: 'env:P' } },
  scopes: { security: { enabled: true } },
});

function ctx(root: string, envName = 'staging', mode: 'passive' | 'active' = 'passive'): ScopeContext {
  const c = { ...cfg, defaultEnvironment: envName, scopes: { ...cfg.scopes, security: { ...cfg.scopes.security, mode } } };
  return { root, app: 'shop', appDir: join(root, 'apps', 'shop'), cfg: c, envName, env: c.environments[envName]!, runId: 'r1', scopeDir: () => root, pages: [] };
}

const SCOPE = (hosts: string[], techniques = ['passive'], to = '2099-01-01T00:00:00Z') =>
  `owner: QE\napprover: human:lead\napprovedAt: 2026-12-01\nhosts: [${hosts.join(', ')}]\nwindow: { from: 2026-01-01T00:00:00Z, to: ${to} }\ntechniques: [${techniques.join(', ')}]\n`;

test('AC-10: the security scope refuses without a signed-off scope file, outside it, or out of its window', () => {
  const root = workspace();
  const file = join(root, 'apps', 'shop', 'security-scope.yaml');
  assert.match(checkScopeFile(ctx(root)).error!, /no signed-off scope file/);
  writeFileSync(file, SCOPE(['other.example']));
  assert.match(checkScopeFile(ctx(root)).error!, /not listed in the signed-off scope file/);
  writeFileSync(file, SCOPE(['staging.shop.example'], ['passive'], '2026-06-01T00:00:00Z'));
  assert.match(checkScopeFile(ctx(root)).error!, /outside the approved time window/);
  writeFileSync(file, SCOPE(['staging.shop.example']));
  assert.equal(checkScopeFile(ctx(root)).error, undefined);
  assert.match(checkScopeFile(ctx(root, 'staging', 'active')).error!, /allows only passive/);
  writeFileSync(file, SCOPE(['shop.example'], ['passive', 'active']));
  assert.match(checkScopeFile(ctx(root, 'prod', 'active')).error!, /refused in production/);
});

test('security headers and cookies map to OWASP with severities', () => {
  const healthy = { 'content-security-policy': "default-src 'self'; frame-ancestors 'none'", 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'strict-transport-security': 'max-age=31536000' };
  assert.deepEqual(headerFindings(healthy, '/', true), []);
  const { 'x-content-type-options': _n, ...broken } = healthy;
  const f = headerFindings({ ...broken, server: 'nginx/1.25.3' }, '/', true);
  assert.deepEqual(f.map((x) => `${x.id}:${x.severity}`).sort(), ['sec:disclosure-server:/:low', 'sec:nosniff-missing:/:medium']);
  assert.match(f.find((x) => x.id.startsWith('sec:nosniff'))!.standard!, /A05:2021/);
  assert.deepEqual(headerFindings({}, '/', false).map((x) => x.id).sort(), ['sec:clickjacking:/', 'sec:csp-missing:/', 'sec:nosniff-missing:/', 'sec:referrer-policy-missing:/']);
  const cookies = cookieChecks(['sid=abc; Path=/', 'theme=dark; Secure; SameSite=Lax', 'sid=; Max-Age=0'], '/login', true);
  assert.deepEqual(cookies.map((c) => `${c.id}:${c.severity}`).sort(), ['sec:cookie-httponly:sid:high', 'sec:cookie-samesite:sid:low', 'sec:cookie-secure:sid:medium']);
});

test('verdicts, counts and medians follow the policy rules', () => {
  const fs = [{ id: 'a', severity: 'low' as const, title: '' }, { id: 'b', severity: 'medium' as const, title: '', baselined: true }];
  assert.equal(verdictFrom(fs, 'medium'), 'warn');
  assert.equal(verdictFrom([...fs, { id: 'c', severity: 'high', title: '' }], 'high'), 'fail');
  assert.deepEqual(counts(fs), { info: 0, low: 1, medium: 0, high: 0 });
  assert.equal(median([5, 1, 3]), 3);
  assert.equal(median([4, 1, 3, 2]), 2.5);
});

test('audit pages default to discovered routes as the least-privileged role', () => {
  const model = {
    access: { '/': { anonymous: 'ok', customer: 'ok', admin: 'ok' }, '/cart': { anonymous: 'login', customer: 'ok', admin: 'ok' }, '/admin': { anonymous: 'login', customer: 'forbidden', admin: 'ok' }, '/gone': { anonymous: 'not-found' } },
    pages: { '/': { sample: '/', type: 'content' }, '/cart': { sample: '/cart', type: 'form' }, '/admin': { sample: '/admin', type: 'content' }, '/gone': { sample: '/gone', type: 'error' } },
  } as never;
  assert.deepEqual(auditPages(cfg, model), [{ path: '/' }, { path: '/admin', role: 'admin' }, { path: '/cart', role: 'customer' }]);
  assert.deepEqual(auditPages(cfg, undefined), [{ path: '/' }]);
});

test('accessibility baseline: accepted entries carry owner and expiry and are added once', () => {
  const root = workspace();
  mkdirSync(join(root, 'apps', 'shop'), { recursive: true });
  const file = join(root, 'apps', 'shop', 'a11y-baseline.json');
  const findings = [{ id: 'a11y:color-contrast:/:p', severity: 'high' as const, title: 'contrast' }, { id: 'perf:lcp:/:mobile', severity: 'high' as const, title: 'lcp' }];
  assert.equal(acceptIntoBaseline(file, findings, 'human:dev', '2027-01-31', 'brand colours change in Q1'), 1);
  assert.equal(acceptIntoBaseline(file, findings, 'human:dev', '2027-01-31', 'again'), 0);
});
