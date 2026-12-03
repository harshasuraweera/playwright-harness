// Reference shop for discovery and API tests: two roles, forms with constraints, a JSON API, permission
// differences and destructive actions. Zero dependencies. Usage: node server.mjs [port]
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';

const port = Number(process.argv[2] ?? process.env.PORT ?? 4310);
// Deliberate regressions for the scope acceptance test (AC-06): REFAPP_BREAK=slow,contrast,header,firefox
const BREAK = new Set((process.env.REFAPP_BREAK ?? '').split(',').filter(Boolean));
const SECURITY_HEADERS = {
  'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
};
if (BREAK.has('header')) delete SECURITY_HEADERS['x-content-type-options'];
const USERS = {
  customer: { password: process.env.REFAPP_CUSTOMER_PASS ?? 'customer-pass', role: 'customer', name: 'Casey Customer' },
  admin: { password: process.env.REFAPP_ADMIN_PASS ?? 'admin-pass', role: 'admin', name: 'Ada Admin' },
};
const PRODUCTS = [
  { id: 1, name: 'Blue mug', price: 12.5, stock: 40 },
  { id: 2, name: 'Green teapot', price: 39, stock: 5 },
  { id: 3, name: 'Red kettle', price: 54.9, stock: 0 },
];
const sessions = new Map(); // sid -> { user, cart: [{ itemId, productId, quantity }] }
let nextItem = 1;
const NOTES = [];
let nextNote = 1;

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const session = (req) => sessions.get(/(?:^|;\s*)sid=([a-f0-9]+)/.exec(req.headers.cookie ?? '')?.[1] ?? '');

function page(req, title, body) {
  const s = session(req);
  const nav = [
    '<a href="/">Home</a>', '<a href="/products">Products</a>',
    s ? '<a href="/cart">Cart</a>' : '', s ? '<a href="/profile">Profile</a>' : '',
    s?.user.role === 'admin' ? '<a href="/admin">Admin</a>' : '',
    s ? '<a href="/logout">Log out</a>' : '<a href="/login">Log in</a>',
  ].filter(Boolean).join(' ');
  const style = `<style>td a { display: inline-block; min-height: 24px; padding: 4px 0; }${BREAK.has('contrast') ? ' main p { color: #bbbbbb; background: #ffffff; }' : ''}</style>`;
  const firefoxBug = BREAK.has('firefox') ? `<script>if (navigator.userAgent.includes('Firefox')) document.addEventListener('DOMContentLoaded', () => { document.querySelector('h1').textContent = 'Something went wrong'; });</script>` : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)} - RefShop</title>${style}${firefoxBug}</head>
<body><header><nav aria-label="Main">${nav}</nav></header><main><h1>${esc(title)}</h1>${body}</main></body></html>`;
}

function send(res, status, body, type = 'text/html; charset=utf-8', headers = {}) {
  res.writeHead(status, { 'content-type': type, ...SECURITY_HEADERS, ...headers });
  res.end(body);
}
const json = (res, status, data) => send(res, status, JSON.stringify(data), 'application/json');

async function readBody(req, limit = 10_000) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > limit) return { tooLarge: true };
    chunks.push(c);
  }
  return { text: Buffer.concat(chunks).toString('utf8') };
}

function requireUser(req, res, role) {
  const s = session(req);
  if (!s) { json(res, 401, { error: 'authentication required' }); return null; }
  if (role && s.user.role !== role) { json(res, 403, { error: 'forbidden' }); return null; }
  return s;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const p = url.pathname;
  const s = session(req);

  if (BREAK.has('slow') && req.method === 'GET' && !p.startsWith('/api/')) await new Promise((r) => setTimeout(r, 3000));

  // ---------- pages ----------
  if (req.method === 'GET' && p === '/') return send(res, 200, page(req, 'Welcome', `<p>${s ? `Signed in as ${esc(s.user.name)}.` : 'Browse our products.'}</p>`));
  if (req.method === 'GET' && p === '/login') {
    return send(res, 200, page(req, 'Log in', `<form method="post" action="/login${url.search}">
      <label>Username <input name="username" autocomplete="username" required></label>
      <label>Password <input name="password" type="password" autocomplete="current-password" required></label>
      <button type="submit">Log in</button></form>`));
  }
  if (req.method === 'POST' && p === '/login') {
    const form = new URLSearchParams((await readBody(req)).text ?? '');
    const user = USERS[form.get('username') ?? ''];
    if (!user || user.password !== form.get('password')) return send(res, 401, page(req, 'Log in', '<p role="alert">Invalid username or password.</p><p><a href="/login">Try again</a></p>'));
    const sid = randomBytes(16).toString('hex');
    sessions.set(sid, { user, cart: [] });
    return send(res, 303, '', 'text/plain', { location: url.searchParams.get('next') ?? '/', 'set-cookie': `sid=${sid}; HttpOnly; SameSite=Lax; Path=/` });
  }
  if (req.method === 'GET' && p === '/logout') {
    if (s) for (const [k, v] of sessions) if (v === s) sessions.delete(k);
    return send(res, 303, '', 'text/plain', { location: '/', 'set-cookie': 'sid=; Max-Age=0; Path=/' });
  }
  if (req.method === 'GET' && p === '/products') {
    return send(res, 200, page(req, 'Products', `<table aria-label="Products"><thead><tr><th>Name</th><th>Price</th><th>Stock</th></tr></thead><tbody id="rows"></tbody></table>
      <script>fetch('/api/products').then(r => r.json()).then(list => { document.querySelector('#rows').innerHTML = list.map(x =>
        '<tr><td><a href="/products/' + x.id + '">' + x.name + '</a></td><td>' + x.price.toFixed(2) + ' EUR</td><td>' + (x.stock ? x.stock : 'Out of stock') + '</td></tr>').join(''); });</script>`));
  }
  const detail = /^\/products\/(\d+)$/.exec(p);
  if (req.method === 'GET' && detail) {
    const prod = PRODUCTS.find((x) => x.id === Number(detail[1]));
    if (!prod) return send(res, 404, page(req, 'Not found', '<p>No such product.</p>'));
    return send(res, 200, page(req, prod.name, `<p id="price"></p>
      <button type="button" aria-haspopup="dialog" onclick="document.querySelector('#ship').showModal()">Shipping info</button>
      <dialog id="ship" aria-label="Shipping"><p>Orders over 100 EUR ship free. Out-of-stock items cannot be added to the cart.</p><button onclick="this.closest('dialog').close()">Close</button></dialog>
      <script>fetch('/api/products/${prod.id}').then(r => r.json()).then(x => { document.querySelector('#price').textContent = x.price.toFixed(2) + ' EUR'; });</script>`));
  }
  if (req.method === 'GET' && p === '/cart') {
    if (!s) return send(res, 303, '', 'text/plain', { location: '/login?next=/cart' });
    const rows = s.cart.map((i) => `<li>${esc(PRODUCTS.find((x) => x.id === i.productId)?.name)} x ${i.quantity} <button type="button" data-item="${i.itemId}">Remove item</button></li>`).join('');
    return send(res, 200, page(req, 'Cart', `<ul aria-label="Cart items">${rows || '<li>Your cart is empty.</li>'}</ul>
      <form id="add" onsubmit="event.preventDefault(); fetch('/api/cart', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ productId: Number(this.product.value), quantity: Number(this.quantity.value) }) }).then(r => r.ok ? location.reload() : r.json().then(e => { document.querySelector('#err').textContent = e.error; }))">
        <label>Product <select name="product" required>${PRODUCTS.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select></label>
        <label>Quantity <input name="quantity" type="number" min="1" max="99" value="1" required></label>
        <button type="submit">Add to cart</button><p id="err" role="alert"></p></form>
      <p><a href="/checkout">Checkout</a></p>`));
  }
  if (req.method === 'GET' && p === '/checkout') {
    if (!s) return send(res, 303, '', 'text/plain', { location: '/login?next=/checkout' });
    return send(res, 200, page(req, 'Checkout', `<form onsubmit="event.preventDefault()"><label>Card number <input name="card" inputmode="numeric" pattern="[0-9]{16}" required></label><button type="submit">Pay now</button></form>`));
  }
  if (req.method === 'GET' && p === '/profile') {
    if (!s) return send(res, 303, '', 'text/plain', { location: '/login?next=/profile' });
    return send(res, 200, page(req, 'Profile', `<form onsubmit="event.preventDefault(); document.querySelector('#saved').hidden = false">
      <label>Full name <input name="fullName" required maxlength="50" value="${esc(s.user.name)}"></label>
      <label>Email <input name="email" type="email" required></label>
      <label>Phone <input name="phone" pattern="[0-9]{10}" title="10 digits"></label>
      <label>Country <select name="country"><option>Germany</option><option>France</option><option>Sri Lanka</option></select></label>
      <button type="submit">Save profile</button><p id="saved" hidden>Profile saved.</p></form>`));
  }
  if (req.method === 'GET' && p === '/admin') {
    if (!s) return send(res, 303, '', 'text/plain', { location: '/login?next=/admin' });
    if (s.user.role !== 'admin') return send(res, 403, page(req, 'Forbidden', '<p>You do not have access to this page.</p>'));
    return send(res, 200, page(req, 'Admin', `<div role="tablist"><button role="tab" aria-selected="true">Users</button><button role="tab" aria-selected="false">Audit log</button></div>
      <table aria-label="Users"><tbody id="users"></tbody></table>
      <script>fetch('/api/admin/users').then(r => r.json()).then(u => { document.querySelector('#users').innerHTML = u.map(x => '<tr><td>' + x.username + '</td><td>' + x.role + '</td><td><button>Delete user</button></td></tr>').join(''); });</script>`));
  }

  // ---------- API ----------
  if (p.startsWith('/api/')) {
    if (req.method === 'GET' && p === '/api/products') return json(res, 200, PRODUCTS);
    const pid = /^\/api\/products\/(\d+)$/.exec(p);
    if (req.method === 'GET' && pid) {
      const prod = PRODUCTS.find((x) => x.id === Number(pid[1]));
      return prod ? json(res, 200, prod) : json(res, 404, { error: 'product not found' });
    }
    if (p === '/api/me' && req.method === 'GET') {
      const u = requireUser(req, res);
      return u && json(res, 200, { username: Object.keys(USERS).find((k) => USERS[k] === u.user), role: u.user.role, name: u.user.name });
    }
    if (p === '/api/cart' && req.method === 'GET') {
      const u = requireUser(req, res);
      return u && json(res, 200, u.cart);
    }
    if (p === '/api/cart' && req.method === 'POST') {
      const u = requireUser(req, res);
      if (!u) return;
      if (!/^application\/json/.test(req.headers['content-type'] ?? '')) return json(res, 415, { error: 'content type must be application/json' });
      const body = await readBody(req);
      if (body.tooLarge) return json(res, 413, { error: 'payload too large' });
      let data;
      try { data = JSON.parse(body.text); } catch { return json(res, 400, { error: 'invalid JSON' }); }
      if (!data || typeof data !== 'object' || Array.isArray(data)) return json(res, 400, { error: 'body must be an object' });
      if (!Number.isInteger(data.productId)) return json(res, 400, { error: 'productId must be an integer' });
      if (!Number.isInteger(data.quantity) || data.quantity < 1 || data.quantity > 99) return json(res, 400, { error: 'quantity must be between 1 and 99' });
      const prod = PRODUCTS.find((x) => x.id === data.productId);
      if (!prod) return json(res, 404, { error: 'product not found' });
      if (!prod.stock) return json(res, 409, { error: 'product is out of stock' });
      const item = { itemId: nextItem++, productId: prod.id, quantity: data.quantity };
      u.cart.push(item);
      return json(res, 201, item);
    }
    const item = /^\/api\/cart\/(\d+)$/.exec(p);
    if (item && req.method === 'DELETE') {
      const u = requireUser(req, res);
      if (!u) return;
      const i = u.cart.findIndex((x) => x.itemId === Number(item[1]));
      if (i < 0) return json(res, 404, { error: 'item not found' });
      u.cart.splice(i, 1);
      res.writeHead(204);
      return res.end();
    }
    // Shared notes, for test-data seeding and sweeping (any signed-in user).
    if (p === '/api/notes' && req.method === 'GET') { const u = requireUser(req, res); return u && json(res, 200, NOTES); }
    if (p === '/api/notes' && req.method === 'POST') {
      const u = requireUser(req, res);
      if (!u) return;
      let data; try { data = JSON.parse((await readBody(req)).text ?? ''); } catch { return json(res, 400, { error: 'invalid JSON' }); }
      if (typeof data?.name !== 'string' || !data.name) return json(res, 400, { error: 'name is required' });
      const note = { id: nextNote++, name: data.name };
      NOTES.push(note);
      return json(res, 201, note);
    }
    const note = /^\/api\/notes\/(\d+)$/.exec(p);
    if (note && req.method === 'DELETE') {
      const u = requireUser(req, res);
      if (!u) return;
      const i = NOTES.findIndex((n) => n.id === Number(note[1]));
      if (i < 0) return json(res, 404, { error: 'note not found' });
      NOTES.splice(i, 1);
      res.writeHead(204);
      return res.end();
    }
    if (p === '/api/admin/users' && req.method === 'GET') {
      const u = requireUser(req, res, 'admin');
      return u && json(res, 200, Object.entries(USERS).map(([username, x]) => ({ username, role: x.role })));
    }
    return json(res, 404, { error: 'not found' });
  }
  send(res, 404, page(req, 'Not found', '<p>Page not found.</p>'));
});

// HOST=0.0.0.0 lets containers (ZAP, k6) reach the app through the host gateway.
const host = process.env.HOST ?? '127.0.0.1';
server.listen(port, host, () => console.log(`refapp listening on http://${host}:${port}`));
