// Runs against `npm run dev` with ADMIN_PASSWORD=test-password-1 and an empty local database.
import test from 'node:test';
import assert from 'node:assert/strict';
const base = process.env.BASE || 'http://localhost:8787';
let cookie = '';
const call = async (path, body, headers = {}) => {
  const r = await fetch(base + path, body === undefined ? { headers: { cookie } } : { method: 'POST', body: body instanceof Uint8Array ? body : JSON.stringify(body), headers: { cookie, ...headers } });
  return { status: r.status, set: r.headers.get('set-cookie'), data: await r.json().catch(() => null) };
};
const stock = async id => (await call('/api/shop')).data.products.find(p => p.id === id)?.stock;
const order = (more = {}) => ({ key: crypto.randomUUID(), name: 'Test', phone: '০১৭১২৩৪৫৬৭৮', address: 'House 1, Dhaka', area: 'dhaka', pay: 'cod', items: [{ id: 3, opt: '', qty: 2 }], total: 2570, ...more });

test('shop flow', async () => {
  assert.equal((await call('/api/shop')).data.products.length, 33);
  assert.equal(await stock(3), 15);
  const o = order(), a = await call('/api/orders', o), b = await call('/api/orders', o);
  assert.equal(a.status, 200); assert.equal(a.data.code, b.data.code); assert.equal(a.data.phone, '01712345678'); assert.ok(!('key' in a.data));
  assert.equal(await stock(3), 13);
  assert.equal((await call('/api/orders', order({ total: 1 }))).status, 409);
  assert.equal((await call('/api/orders', order({ items: [{ id: 3, opt: '', qty: -2 }] }))).status, 400);
  assert.equal((await call('/api/orders', order({ items: [{ id: 3, qty: 10 }, { id: 3, qty: 10 }], total: 25070 }))).status, 409);
  assert.equal((await call('/api/orders', order({ pay: 'bkash', trx: 'ABCD123456' }))).status, 400);
  // two buyers, one stock: goal net has 6
  const race = await Promise.all([1, 2].map(() => call('/api/orders', order({ items: [{ id: 10, opt: '', qty: 4 }], total: 16870 }))));
  assert.deepEqual(race.map(r => r.status).sort(), [200, 409]); assert.equal(await stock(10), 2);
  assert.equal((await call('/api/track', { code: a.data.code, phone: '01712345678' })).data.id, a.data.id);
  assert.equal((await call('/api/track', { code: a.data.code, phone: '01712345679' })).status, 404);

  for (const p of ['data', 'product', 'order', 'settings', 'image', 'samples-delete', 'product-delete', 'push', 'review-delete']) assert.equal((await call('/api/admin/' + p, {})).status, 401, p);
  assert.equal((await call('/api/admin/login', { password: 'wrong' })).status, 401);
  const l = await call('/api/admin/login', { password: 'test-password-1' });
  assert.match(l.set, /HttpOnly; SameSite=Strict/); cookie = l.set.split(';')[0];
  assert.equal((await call('/api/admin/data', {}, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await call('/api/admin/data', {})).data.orders.length, 2);

  const id = a.data.id;
  const who = { code: a.data.code, phone: '01712345678' };
  assert.equal((await call('/api/review', { ...who, id: 3, stars: 5 })).status, 400);
  assert.equal((await call('/api/push', { ...who, endpoint: 'https://localhost/x' })).status, 400);
  assert.equal((await call('/api/push', { ...who, phone: '01712345679', endpoint: 'https://fcm.googleapis.com/fcm/send/test' })).status, 404);
  assert.equal((await call('/api/push', { ...who, endpoint: 'https://fcm.googleapis.com/fcm/send/test' })).status, 200);
  assert.equal(Buffer.from((await call('/api/push/key')).data.key, 'base64url').length, 65);
  assert.equal((await call('/api/admin/order', { id, status: 'shipped' })).data.status, 'shipped');
  await call('/api/admin/order', { id, status: 'delivered' });
  assert.equal((await call('/api/review', { ...who, id: 4, stars: 5 })).status, 400);
  for (const stars of [2, 5]) assert.equal((await call('/api/review', { ...who, id: 3, stars, text: 'ভালো' })).status, 200);
  const seen = (await call('/api/shop')).data.products.find(p => p.id === 3); assert.equal(seen.votes, 1); assert.equal(seen.stars, 5);
  assert.deepEqual((await call('/api/reviews?id=3')).data.map(r => [r.name, r.text]), [['Test', 'ভালো']]);
  await call('/api/admin/review-delete', { order_id: id, product: 3 }); assert.equal((await call('/api/reviews?id=3')).data.length, 0);
  await call('/api/admin/order', { id, status: 'cancelled' }); await call('/api/admin/order', { id, status: 'cancelled' });
  assert.equal(await stock(3), 15);
  assert.equal((await call('/api/admin/order', { id, status: 'new' })).status, 409);

  const img = await call('/api/admin/image', new Uint8Array([0xff, 0xd8, 1, 2, 3]));
  assert.equal((await fetch(base + '/img/' + img.data.id)).headers.get('content-type'), 'image/jpeg');
  assert.equal((await call('/api/admin/image', new TextEncoder().encode('<svg>'))).status, 400);
  const p = { name: 'হকি স্টিক', cat: 'হকি', price: '৯০০', old: '', stock: '5', options: '', about: '', image: img.data.id };
  const made = (await call('/api/admin/product', p)).data; assert.equal(made.price, 900); assert.equal(await stock(made.id), 5);
  await call('/api/orders', order({ items: [{ id: made.id, opt: '', qty: 1 }], total: 970 }));
  await call('/api/admin/product', { ...p, id: made.id, stock: 10, stockWas: 5 }); assert.equal(await stock(made.id), 9);
  await call('/api/admin/product', { ...p, id: made.id, hidden: true, stock: 9, stockWas: 9 }); assert.equal(await stock(made.id), undefined);
  assert.equal((await call('/api/orders', order({ items: [{ id: made.id, opt: '', qty: 1 }], total: 970 }))).status, 409);
  const s = (await call('/api/admin/data', {})).data.settings;
  assert.equal((await call('/api/admin/settings', { ...s, bkash: '123' })).status, 400);
  assert.equal((await call('/api/admin/settings', { ...s, bkash: '01555000000' })).status, 200);
  assert.equal((await call('/api/orders', order({ pay: 'bkash', trx: 'abcd123456' }))).data.trx, 'ABCD123456');
  // flash price and voucher: football 1350, flash 1190, two of them
  const deal = more => call('/api/orders', order({ items: [{ id: 6, opt: '', qty: 2 }], ...more }));
  assert.equal((await deal({ total: 2450 })).status, 409);
  assert.equal((await call('/api/admin/settings', { ...s, vouchers: 'BAD' })).status, 400);
  await call('/api/admin/settings', { ...s, flashUntil: '2099-01-01T00:00', vouchers: 'EID100, ১০০, 2000\nBIG, 500, 9000' });
  assert.equal((await deal({ total: 2450 })).status, 200);
  const cut = await deal({ voucher: 'eid100', total: 2350 }); assert.equal(cut.data.off, 100); assert.equal(cut.data.total, 2350);
  assert.equal((await deal({ voucher: 'BIG', total: 1950 })).status, 409);
  await call('/api/admin/settings', { ...s, flashUntil: '2020-01-01T00:00' });
  assert.equal((await deal({ total: 2450 })).status, 409); assert.equal((await deal({ total: 2770 })).status, 200);
  await call('/api/admin/samples-delete', {});
  assert.equal((await call('/api/shop')).data.products.length, 0);
  for (let i = 0; i < 8; i++) await call('/api/admin/login', { password: 'x' });
  assert.equal((await call('/api/admin/login', { password: 'test-password-1' })).status, 429);
});
