import assert from 'node:assert/strict';
import { test } from 'node:test';
import { approvalNeed, approve, blocked, canAsk, secretNeed } from '../src/core/needs.ts';
import { roleSecretNeeds } from '../src/discover/auth.ts';

test('blocked lists only open needs and clears once they are satisfied', () => {
  delete process.env.QEH_T_PASS;
  const needs = [secretNeed('env:QEH_T_PASS', 'password'), approvalNeed('t-prod', 'Run against production?')];
  const b = blocked('run', needs);
  assert.equal(b?.status, 'fail');
  assert.deepEqual(b?.needs?.map((n) => n.id), ['secret:QEH_T_PASS', 'approve:t-prod']);
  process.env.QEH_T_PASS = 'x';
  approve(['approve:t-prod']);
  assert.equal(blocked('run', needs), undefined);
  delete process.env.QEH_T_PASS;
});

test('roleSecretNeeds asks only for unset references of the named roles', () => {
  process.env.QEH_T_USER = 'u';
  delete process.env.QEH_T_PW;
  const roles = { admin: { username: 'env:QEH_T_USER', password: 'env:QEH_T_PW' }, other: { username: 'env:QEH_T_NOPE', password: 'env:QEH_T_NOPE2' } };
  assert.deepEqual(roleSecretNeeds(roles, ['admin']).map((n) => n.env), ['QEH_T_PW']);
});

test('no prompting under --json or CI', () => {
  assert.equal(canAsk(true), false);
  const ci = process.env.CI;
  process.env.CI = 'true';
  assert.equal(canAsk(false), false);
  if (ci === undefined) delete process.env.CI; else process.env.CI = ci;
});
