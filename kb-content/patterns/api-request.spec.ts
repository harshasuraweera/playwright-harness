// pattern: api-request
// title: API tests with the request fixture, status and body assertions, and cleanup
// topics: API testing, request, APIRequestContext, toBeOK, post, delete, json, REST
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@playwright/test';

let server: Server;
let baseURL: string;
const items = new Map<string, { id: string; name: string }>();

test.beforeAll(async () => {
  server = createServer((req, res) => {
    const send = (status: number, body?: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(body === undefined ? '' : JSON.stringify(body));
    };
    const id = req.url?.split('/')[2];
    if (req.method === 'POST' && req.url === '/items') {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        const { name } = JSON.parse(raw || '{}');
        if (typeof name !== 'string' || !name) return send(400, { error: 'name is required' });
        const item = { id: String(items.size + 1), name };
        items.set(item.id, item);
        send(201, item);
      });
    } else if (req.method === 'GET' && id) send(items.has(id) ? 200 : 404, items.get(id) ?? { error: 'not found' });
    else if (req.method === 'DELETE' && id) send(items.delete(id) ? 204 : 404);
    else send(405);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

test.afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

test('create, read and delete a resource', async ({ request }) => {
  const created = await request.post(`${baseURL}/items`, { data: { name: 'qeh synthetic' } });
  expect(created.status()).toBe(201);
  const item = await created.json();
  expect(item).toMatchObject({ name: 'qeh synthetic' });

  const read = await request.get(`${baseURL}/items/${item.id}`);
  await expect(read).toBeOK();

  const removed = await request.delete(`${baseURL}/items/${item.id}`);
  expect(removed.status()).toBe(204);
  expect((await request.get(`${baseURL}/items/${item.id}`)).status()).toBe(404);
});

test('missing required field is rejected with 400', async ({ request }) => {
  const res = await request.post(`${baseURL}/items`, { data: {} });
  expect(res.status()).toBe(400);
  expect(await res.json()).toEqual({ error: 'name is required' });
});
