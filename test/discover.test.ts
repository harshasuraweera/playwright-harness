import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { coverage, example, generateApiCases } from '../src/api/generate.ts';
import { parseSpec } from '../src/api/spec.ts';
import { totp } from '../src/discover/auth.ts';
import { isDestructive, pathTemplate, type PageObs } from '../src/discover/crawl.ts';
import { mergeRules, type Rule } from '../src/discover/discover.ts';
import { buildModel, inferRules, riskMap } from '../src/discover/infer.ts';
import { draftCase } from '../src/plan/plan.ts';

test('TOTP matches the RFC 6238 test vector', () => {
  // Secret "12345678901234567890" in base32; T = 59 s gives 94287082 (8 digits), 287082 with 6.
  assert.equal(totp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 59_000, 30, 8), '94287082');
  assert.equal(totp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 59_000), '287082');
});

test('path templates and destructive-action classification', () => {
  assert.equal(pathTemplate('/products/42'), '/products/{id}');
  assert.equal(pathTemplate('/orders/0f8fad5b-d9cb-469f-a165-70867728950e/items'), '/orders/{id}/items');
  assert.equal(pathTemplate('/'), '/');
  for (const t of ['Delete user', 'Pay now', 'Log out', 'Remove item', 'Place order']) assert.ok(isDestructive(t), t);
  for (const t of ['Shipping info', 'Add filter', 'Next']) assert.ok(!isDestructive(t), t);
});

const page = (over: Partial<PageObs>): PageObs => ({ role: 'customer', url: 'http://x.test/cart', path: '/cart', status: 200, title: 'Cart', h1: 'Cart', depth: 1, links: [], buttons: [], denied: [], dialogs: [], tabs: [], alerts: [], forms: [], snapshot: '- heading "Cart"', ...over });

function sampleModel() {
  const cart = page({
    forms: [{ index: 0, name: '', method: 'get', submit: 'Add', fields: [{ name: 'quantity', label: 'Quantity', tag: 'input', type: 'number', required: true, min: '1', max: '99', probes: [{ value: '', valid: false, message: 'Fill out' }, { value: '0', valid: false, message: 'x' }, { value: '1', valid: true, message: '' }, { value: '99', valid: true, message: '' }, { value: '100', valid: false, message: 'x' }] }] }],
    dialogs: [{ trigger: 'Info', text: 'Orders over 100 EUR ship free. Thanks for shopping.' }],
  });
  const admin = page({ url: 'http://x.test/admin', path: '/admin', title: 'Admin', h1: 'Admin', role: 'admin', denied: ['Delete user'] });
  const access = { '/admin': { anonymous: 'login', customer: 'forbidden', admin: 'ok' }, '/cart': { anonymous: 'login', customer: 'ok', admin: 'ok' } } as const;
  return buildModel('shop', 'local', 'http://x.test/', ['anonymous', 'customer', 'admin'], [cart, admin], [], structuredClone(access) as never, [], (p, r) => `evidence/${p}.${r}.yaml`);
}

test('rule inference: access, constraints confirmed by probes, UI copy', () => {
  const rules = inferRules(sampleModel(), []);
  const kinds = rules.map((r) => `${r.kind}:${r.page}:${r.confidence}`).sort();
  assert.deepEqual(kinds, [
    'access-login:/admin:high', 'access-login:/cart:high', 'access-role:/admin:medium',
    'field-range:/cart:high', 'field-required:/cart:high', 'page-available:/admin:high', 'page-available:/cart:high', 'ui-copy:/cart:low',
  ]);
  assert.match(rules.find((r) => r.kind === 'field-range')!.statement, /"Quantity" accepts values from 1 to 99/);
  assert.match(rules.find((r) => r.kind === 'ui-copy')!.statement, /Orders over 100 EUR ship free\./);
  const risks = riskMap(sampleModel());
  assert.deepEqual(risks.map((r) => r.path).sort(), ['/admin', '/cart']);
  assert.ok(risks[0]!.score >= risks[1]!.score, 'ranked by score');
  assert.ok(risks.find((r) => r.path === '/admin')!.impact.includes('authorization'));
});

test('re-discovery keeps rule IDs and human decisions, and marks vanished rules stale', () => {
  const hyps = inferRules(sampleModel(), []);
  const first = mergeRules([], hyps).rules;
  const approved: Rule[] = first.map((r) => (r.kind === 'field-range' ? { ...r, status: 'approved', decidedBy: 'human:lead', statement: 'Edited by a person.' } : r));
  const again = mergeRules(approved, hyps.filter((h) => h.kind !== 'ui-copy'));
  assert.deepEqual(again.added, []);
  assert.deepEqual(again.rules.map((r) => r.id), first.map((r) => r.id));
  const range = again.rules.find((r) => r.kind === 'field-range')!;
  assert.equal(range.status, 'approved');
  assert.equal(range.statement, 'Edited by a person.');
  assert.deepEqual(again.stale, [first.find((r) => r.kind === 'ui-copy')!.id]);
});

test('approved rules draft boundary and access cases with the least-privileged role', () => {
  const model = sampleModel();
  const rules = mergeRules([], inferRules(model, [])).rules;
  const range = draftCase(rules.find((r) => r.kind === 'field-range')!, model, 'high')!;
  assert.equal(range.technique, 'boundary');
  assert.deepEqual(range.preconditions, ['I am signed in as "customer"']);
  assert.deepEqual(range.steps.slice(1).map((s) => s.action), ['I enter "0" in the "Quantity" field', 'I enter "1" in the "Quantity" field', 'I enter "99" in the "Quantity" field', 'I enter "100" in the "Quantity" field']);
  const denied = draftCase(rules.find((r) => r.kind === 'access-role')!, model, 'high')!;
  assert.deepEqual(denied.preconditions, ['I am signed in as "customer"']);
  assert.equal(denied.steps[0]!.expected, 'Access is denied');
  assert.equal(draftCase(rules.find((r) => r.kind === 'ui-copy')!, model, 'low'), undefined, 'UI copy needs the analyst first');
});

const refSpec = readFileSync(join(import.meta.dirname, '..', 'examples', 'refapp', 'openapi.yaml'), 'utf8');

test('AC-05: every operation gets a validated happy path and every operation with inputs a negative test', () => {
  const spec = parseSpec(refSpec);
  const cases = generateApiCases(spec, ['customer', 'admin'], 'inputs/openapi.yaml');
  const cov = coverage(spec, cases);
  assert.equal(cov.totals.operations, 7);
  assert.equal(cov.totals.withHappy, 7);
  assert.equal(cov.totals.withNegative, cov.totals.needingNegative);
  for (const o of cov.operations) {
    const happy = cases.find((c) => c.source.ref === `${o.id}#happy`)!;
    const main = (happy.data as { api: { steps: { schema?: unknown }[] } }).api.steps.at(-1)!;
    if (spec.operations.find((x) => x.id === o.id)!.responses[String(o.statusesDeclared.find((s) => s < 300))]?.schema) assert.ok(main.schema, `${o.id} validates its schema`);
  }
  const ids = cases.map((c) => c.id);
  for (const id of ['TC-API-LIST-USERS-WRONG-ROLE-CUSTOMER', 'TC-API-ADD-CART-ITEM-FLOW-REMOVE-CART-ITEM', 'TC-API-ADD-CART-ITEM-BOUNDARY-QUANTITY-ABOVE', 'TC-API-GET-ME-NO-AUTH']) assert.ok(ids.includes(id), id);
  assert.equal(cases.find((c) => c.id.includes('CROSS-USER'))!.status, 'proposed');
  assert.ok(JSON.stringify(cases).length < 200_000, 'oversize payloads stay a $pad marker in case files');
});

test('Swagger 2 converts to the 3.x shape; examples respect schemas', () => {
  const spec = parseSpec(JSON.stringify({
    swagger: '2.0', info: { title: 'Pets', version: '1' }, host: 'pets.example.test', basePath: '/v2', schemes: ['https'],
    definitions: { Pet: { type: 'object', required: ['name'], properties: { id: { type: 'integer' }, name: { type: 'string', example: 'Rex' } } } },
    paths: { '/pet': { post: { operationId: 'addPet', parameters: [{ in: 'body', name: 'body', required: true, schema: { $ref: '#/definitions/Pet' } }], responses: { 200: { description: 'ok', schema: { $ref: '#/definitions/Pet' } }, 405: { description: 'bad' } } } } },
  }));
  assert.equal(spec.server, 'https://pets.example.test/v2');
  const op = spec.operations[0]!;
  assert.equal(op.requestBody!.schema.properties.name.example, 'Rex');
  assert.equal(op.responses['200']!.schema!.type, 'object');
  assert.deepEqual(example({ type: 'object', required: ['q'], properties: { q: { type: 'integer', minimum: 5 } } }), { q: 5 });
});
