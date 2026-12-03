import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { resolveAppConfig } from '../src/config/load.ts';
import { actionAllowed, forbiddenPaths, guardTarget, scanSecrets } from '../src/commands/guard.ts';
import { redact, registerSecret } from '../src/core/redact.ts';
import { newRunId } from '../src/commands/run.ts';

const cfg = resolveAppConfig({}, {
  name: 'shop',
  environments: {
    staging: { baseUrl: 'https://staging.shop.example', class: 'non-prod', mutable: true, allowlist: ['*.cdn.example'] },
    prod: { baseUrl: 'https://shop.example', class: 'production' },
  },
});

test('allowlist: base host and wildcard allowed, others refused', () => {
  assert.equal(guardTarget(cfg, 'staging', 'https://staging.shop.example/cart', 'navigate').status, 'ok');
  assert.equal(guardTarget(cfg, 'staging', 'https://img.cdn.example/a.png', 'navigate').status, 'ok');
  assert.equal(guardTarget(cfg, 'staging', 'https://evil.example/', 'navigate').status, 'fail');
});

test('production refuses submits, active security and load (AC-10)', () => {
  const prod = cfg.environments.prod!;
  for (const a of ['submit', 'security-active', 'load'] as const) assert.equal(actionAllowed(prod, a).allowed, false, a);
  assert.equal(actionAllowed(prod, 'security-passive').allowed, true);
  assert.equal(actionAllowed(cfg.environments.staging!, 'submit').allowed, true);
});

test('secret scan finds literals and ignores references', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qeh-scan-'));
  writeFileSync(join(dir, 'ok.ts'), "const r = { password: 'env:SHOP_PASS' };\n");
  writeFileSync(join(dir, 'bad.ts'), "const r = {\n  password: 'hunter22',\n};\nconst k = 'ghp_abcdefghijklmnopqrstuvwxyz0123';\nconst API_TOKEN = 'abcd1234efgh';\n");
  const findings = scanSecrets(dir).map((f) => `${f.file}:${f.line}:${f.rule}`).sort();
  assert.deepEqual(findings, ['bad.ts:2:literal-credential', 'bad.ts:4:github-token', 'bad.ts:5:literal-credential']);
});

test('forbidden paths: .env and auth sessions, but not .env.example', () => {
  assert.deepEqual(forbiddenPaths(['.env', '.env.example', 'apps/shop/auth/admin.json', 'apps/shop/tests/a.spec.ts', '.env.local']), [
    '.env', 'apps/shop/auth/admin.json', '.env.local',
  ]);
});

test('redaction masks tokens, emails, cards and registered secrets but not run IDs (AC-11)', () => {
  registerSecret('plantedFakeSecret42');
  const runId = newRunId(new Date('2026-12-02T10:15:30Z'));
  const out = redact(`Bearer abc.def.ghi1234 user@example.com 4111 1111 1111 1111 plantedFakeSecret42 ${runId}`);
  assert.ok(!out.includes('user@example.com'));
  assert.ok(!out.includes('4111'));
  assert.ok(!out.includes('plantedFakeSecret42'));
  assert.ok(!out.includes('abc.def'));
  assert.ok(out.includes(runId));
});
