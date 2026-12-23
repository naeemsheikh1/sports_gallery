import { settings as firstSettings, products as firstProducts } from '../public/seed.js';
import { Bad, STATUS, latin, phoneOf, readOrder, readProduct, readReview, readSettings } from '../public/rules.js';

const DAY = 86400;
const now = () => Math.floor(Date.now() / 1000);
const enc = new TextEncoder();

const TABLES = [
  `CREATE TABLE IF NOT EXISTS products (id INTEGER PRIMARY KEY AUTOINCREMENT, cat TEXT NOT NULL, name TEXT NOT NULL, about TEXT NOT NULL, options TEXT NOT NULL, image TEXT NOT NULL, price INTEGER NOT NULL, old INTEGER NOT NULL, flash INTEGER NOT NULL, stock INTEGER NOT NULL CHECK (stock >= 0), hidden INTEGER NOT NULL, sample INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS orders (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, key TEXT NOT NULL UNIQUE, at INTEGER NOT NULL, status TEXT NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL, address TEXT NOT NULL, note TEXT NOT NULL, area TEXT NOT NULL, pay TEXT NOT NULL, trx TEXT NOT NULL, items TEXT NOT NULL, fee INTEGER NOT NULL, voucher TEXT NOT NULL, off INTEGER NOT NULL, total INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS reviews (order_id INTEGER NOT NULL, product INTEGER NOT NULL, stars INTEGER NOT NULL, text TEXT NOT NULL, name TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (order_id, product))`,
  // who: 'owner', or the phone number on an order. The device fetches title, body and url when a push arrives.
  `CREATE TABLE IF NOT EXISTS push (endpoint TEXT PRIMARY KEY, who TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, url TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS images (id TEXT PRIMARY KEY, type TEXT NOT NULL, body BLOB NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS hits (who TEXT PRIMARY KEY, n INTEGER NOT NULL, until INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)`,
];

let ready;
async function setUp(db) {
  await db.batch(TABLES.map(t => db.prepare(t)));
  if (await db.prepare(`SELECT 1 FROM meta WHERE k='settings'`).first()) return;
  // One transaction, so two first visitors cannot both add the samples.
  await db.batch([
    ...firstProducts.map(p => db.prepare(`INSERT INTO products (id,cat,name,about,options,image,price,old,flash,stock,hidden,sample) SELECT ?,?,?,?,?,?,?,?,?,?,0,1 WHERE NOT EXISTS (SELECT 1 FROM meta WHERE k='settings')`)
      .bind(p.id, p.cat, p.name, p.about, p.options, p.image, p.price, p.old, p.flash, p.stock)),
    db.prepare(`INSERT OR IGNORE INTO meta VALUES ('settings', ?)`).bind(JSON.stringify(firstSettings)),
  ]);
}

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers } });

const getSettings = async db => ({ ...firstSettings, ...JSON.parse(await db.prepare(`SELECT v FROM meta WHERE k='settings'`).first('v')) });
const allProducts = async db => (await db.prepare(`SELECT * FROM products ORDER BY id DESC`).all()).results;
const rated = `SELECT p.*, (SELECT count(*) FROM reviews r WHERE r.product=p.id) AS votes, (SELECT avg(stars) FROM reviews r WHERE r.product=p.id) AS stars FROM products p WHERE hidden=0 ORDER BY id DESC`;
const findOrder = (db, b) => db.prepare(`SELECT * FROM orders WHERE code=? AND phone=?`).bind(latin(b.code).toUpperCase().slice(0, 20), phoneOf(b.phone)).first();
const orderOut = ({ key, ...o }) => ({ ...o, items: JSON.parse(o.items) });

// Counts tries per visitor and stops them for a while after too many.
async function limit(db, req, what, max, seconds) {
  const who = `${what}:${req.headers.get('cf-connecting-ip') || 'local'}`, t = now();
  const n = await db.prepare(`INSERT INTO hits VALUES (?1,1,?2) ON CONFLICT(who) DO UPDATE SET n=CASE WHEN until<?3 THEN 1 ELSE n+1 END, until=CASE WHEN until<?3 THEN ?2 ELSE until END RETURNING n`)
    .bind(who, t + seconds, t).first('n');
  if (n > max) throw new Bad('অনেকবার চেষ্টা হয়েছে। কিছুক্ষণ পরে আবার চেষ্টা করুন।', 429);
  if (Math.random() < 0.02) await db.prepare(`DELETE FROM hits WHERE until<?`).bind(t).run();
}

const hmacKey = pw => crypto.subtle.importKey('raw', enc.encode('sports-gallery-session:' + pw), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const unhex = s => new Uint8Array((s.match(/../g) || []).map(h => parseInt(h, 16)));

async function isAdmin(req, env) {
  if (!env.ADMIN_PASSWORD) return false;
  const [, until, sig] = /(?:^|; )admin=(\d+)\.([0-9a-f]{64})/.exec(req.headers.get('cookie') || '') || [];
  if (!sig || Number(until) < now()) return false;
  return crypto.subtle.verify('HMAC', await hmacKey(env.ADMIN_PASSWORD), unhex(sig), enc.encode(until));
}

async function login(req, env, db, body) {
  if ((env.ADMIN_PASSWORD || '').length < 8) throw new Bad('সার্ভারে ADMIN_PASSWORD বসানো হয়নি (কমপক্ষে ৮ অক্ষর)', 503);
  await limit(db, req, 'login', 8, 900);
  const [a, b] = await Promise.all([body.password, env.ADMIN_PASSWORD].map(x => crypto.subtle.digest('SHA-256', enc.encode(String(x ?? '')))));
  if (hex(a) !== hex(b)) throw new Bad('পাসওয়ার্ড ঠিক নেই', 401);
  const until = String(now() + 14 * DAY);
  const sig = hex(await crypto.subtle.sign('HMAC', await hmacKey(env.ADMIN_PASSWORD), enc.encode(until)));
  return json({ ok: true }, 200, { 'set-cookie': cookie(req, `${until}.${sig}`, 14 * DAY) });
}
const cookie = (req, v, age) => `admin=${v}; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=${age}${req.url.startsWith('https:') ? '; Secure' : ''}`;

async function placeOrder(req, db, body, later) {
  const key = String(body.key || '');
  if (!/^[\w-]{16,64}$/.test(key)) throw new Bad('অর্ডারটি আবার দিন');
  const find = () => db.prepare(`SELECT * FROM orders WHERE key=?`).bind(key).first();
  const again = await find(); // a repeated tap or retry gets the same order back
  if (again) return json(orderOut(again));
  await limit(db, req, 'order', 40, 3600);
  const o = readOrder(body, await allProducts(db), await getSettings(db));
  const code = Array.from(crypto.getRandomValues(new Uint8Array(7)), b => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[b % 31]).join('');
  try {
    await db.batch([
      ...Object.entries(o.used).map(([id, n]) => db.prepare(`UPDATE products SET stock=stock-? WHERE id=?`).bind(n, Number(id))),
      db.prepare(`INSERT INTO orders (code,key,at,status,name,phone,address,note,area,pay,trx,items,fee,voucher,off,total) VALUES (?,?,?,'new',?,?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(code, key, now(), o.name, o.phone, o.address, o.note, o.area, o.pay, o.trx, JSON.stringify(o.items), o.fee, o.voucher, o.off, o.total),
    ]);
  } catch (e) {
    const same = await find();
    if (same) return json(orderOut(same));
    if (/CHECK/i.test(e.message)) throw new Bad('একটি পণ্যের স্টক এইমাত্র শেষ হয়েছে। কার্ট দেখে নিন।', 409);
    throw e;
  }
  later(notify(db, req, 'owner', 'নতুন অর্ডার এসেছে', `${o.name}, মোট ${o.total} টাকা`, '/malik'));
  return json(orderOut(await find()));
}

const ADMIN = {
  async data(db) {
    const [products, settings, orders, reviews] = await Promise.all([allProducts(db), getSettings(db), db.prepare(`SELECT * FROM orders ORDER BY id DESC LIMIT 500`).all(), db.prepare(`SELECT * FROM reviews ORDER BY at DESC LIMIT 200`).all()]);
    return { products, settings, orders: orders.results.map(orderOut), reviews: reviews.results };
  },
  async product(db, b) {
    const p = readProduct(b), v = [p.cat, p.name, p.about, p.options, p.image, p.price, p.old, p.flash, p.stock, p.hidden];
    if (!b.id) return db.prepare(`INSERT INTO products (cat,name,about,options,image,price,old,flash,stock,hidden,sample) VALUES (?,?,?,?,?,?,?,?,?,?,0) RETURNING *`).bind(...v).first();
    // Stock is changed by the difference, so an order that arrived while the form was open still counts.
    v[8] = p.stock - Number(b.stockWas);
    if (!Number.isInteger(v[8])) throw new Bad('স্টক সংখ্যায় লিখুন');
    const row = await db.prepare(`UPDATE products SET cat=?,name=?,about=?,options=?,image=?,price=?,old=?,flash=?,stock=max(0,stock+?),hidden=?,sample=0 WHERE id=? RETURNING *`).bind(...v, Number(b.id)).first();
    if (!row) throw new Bad('পণ্যটি পাওয়া যায়নি', 404);
    await dropUnusedImages(db);
    return row;
  },
  async 'product-delete'(db, b) {
    await db.prepare(`DELETE FROM products WHERE id=?`).bind(Number(b.id)).run();
    await dropUnusedImages(db);
    return { ok: true };
  },
  async 'samples-delete'(db) { await db.prepare(`DELETE FROM products WHERE sample=1`).run(); return { ok: true }; },
  async 'review-delete'(db, b) { await db.prepare(`DELETE FROM reviews WHERE order_id=? AND product=?`).bind(Number(b.order_id), Number(b.product)).run(); return { ok: true }; },
  async push(db, b) { await savePush(db, b.endpoint, 'owner'); return { ok: true }; },
  async order(db, b, req, later) {
    if (!Object.hasOwn(STATUS, b.status)) throw new Bad('অবস্থা ঠিক নেই');
    const id = Number(b.id), o = await db.prepare(`SELECT * FROM orders WHERE id=?`).bind(id).first();
    if (!o) throw new Bad('অর্ডারটি পাওয়া যায়নি', 404);
    const set = db.prepare(`UPDATE orders SET status=? WHERE id=? AND status<>'cancelled'`).bind(b.status, id);
    const used = {};
    for (const i of JSON.parse(o.items)) used[i.id] = (used[i.id] || 0) + i.qty;
    // A cancelled order puts its goods back in stock, once.
    if (b.status === 'cancelled') await db.batch([
      ...Object.entries(used).map(([p, n]) => db.prepare(`UPDATE products SET stock=stock+? WHERE id=? AND EXISTS (SELECT 1 FROM orders WHERE id=? AND status<>'cancelled')`).bind(n, Number(p), id)),
      set,
    ]);
    else if (!(await set.run()).meta.changes) throw new Bad('বাতিল অর্ডার আবার চালু করা যায় না', 409);
    if (b.status !== o.status) later(notify(db, req, o.phone, `অর্ডার ${o.code}`, `আপনার অর্ডার: ${STATUS[b.status]}`, '/#orders'));
    return orderOut(await db.prepare(`SELECT * FROM orders WHERE id=?`).bind(id).first());
  },
  async settings(db, b) {
    const s = readSettings(b);
    await db.prepare(`UPDATE meta SET v=? WHERE k='settings'`).bind(JSON.stringify(s)).run();
    return s;
  },
};

/* Push notifications. The push itself is empty; the device then asks /api/push/latest what to show. */
const PUSH_HOST = /^(fcm\.googleapis\.com|([\w-]+\.)*push\.services\.mozilla\.com|[\w-]+\.notify\.windows\.com|([\w-]+\.)*push\.apple\.com)$/;
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function savePush(db, endpoint, who) {
  let u; try { u = new URL(endpoint); } catch { }
  if (!u || u.protocol !== 'https:' || u.port || !PUSH_HOST.test(u.hostname) || endpoint.length > 1000) throw new Bad('এই ব্রাউজারে নোটিফিকেশন চলে না');
  await db.prepare(`INSERT INTO push VALUES (?,?,'','','') ON CONFLICT(endpoint) DO UPDATE SET who=CASE WHEN who='owner' THEN who ELSE excluded.who END`).bind(endpoint, who).run();
}
async function pushKeys(db) {
  const read = async () => { const v = await db.prepare(`SELECT v FROM meta WHERE k='vapid'`).first('v'); return v && JSON.parse(v); };
  const old = await read(); if (old) return old;
  const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const made = { pub: b64(await crypto.subtle.exportKey('raw', k.publicKey)), jwk: await crypto.subtle.exportKey('jwk', k.privateKey) };
  await db.prepare(`INSERT OR IGNORE INTO meta VALUES ('vapid', ?)`).bind(JSON.stringify(made)).run();
  return read();
}
async function notify(db, req, who, title, body, url) {
  const rows = (await db.prepare(`UPDATE push SET title=?, body=?, url=? WHERE who=? RETURNING endpoint`).bind(title, body, url, who).all()).results.slice(0, 10);
  if (!rows.length) return;
  const { pub, jwk } = await pushKeys(db);
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  await Promise.all(rows.map(async ({ endpoint }) => {
    const part = o => b64(enc.encode(JSON.stringify(o)));
    const head = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: now() + 43200, sub: new URL(req.url).origin })}`;
    const sig = b64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(head)));
    const r = await fetch(endpoint, { method: 'POST', headers: { authorization: `vapid t=${head}.${sig}, k=${pub}`, ttl: '86400', urgency: 'high' } });
    if (r.status === 404 || r.status === 410) await db.prepare(`DELETE FROM push WHERE endpoint=?`).bind(endpoint).run();
  }));
}

// Uploads that no product uses are removed after a day, so a form still open keeps its photo.
const dropUnusedImages = db => db.prepare(`DELETE FROM images WHERE CAST(substr(id,1,10) AS INTEGER)<? AND id NOT IN (SELECT image FROM products)`).bind(now() - DAY).run();

async function saveImage(req, db) {
  const body = new Uint8Array(await req.arrayBuffer());
  if (body.length > 900_000) throw new Bad('ছবিটি অনেক বড়', 413);
  const type = body[0] === 0xff && body[1] === 0xd8 ? 'image/jpeg' : body[0] === 0x89 && body[1] === 0x50 ? 'image/png' : '';
  if (!type) throw new Bad('JPG বা PNG ছবি দিন');
  const id = `${now()}-${crypto.randomUUID().slice(0, 13)}`;
  await db.prepare(`INSERT INTO images VALUES (?,?,?)`).bind(id, type, body).run();
  return json({ id });
}

async function route(req, env, later) {
  const url = new URL(req.url), path = url.pathname, db = env.DB;
  if (!/^\/(api|img)\//.test(path)) return env.ASSETS.fetch(req);
  await (ready ??= setUp(db).catch(e => { ready = null; throw e; }));

  if (req.method === 'GET') {
    if (path === '/api/shop') {
      const [products, settings] = await Promise.all([db.prepare(rated).all(), getSettings(db)]);
      return json({ settings, products: products.results });
    }
    if (path === '/api/reviews') return json((await db.prepare(`SELECT stars,text,name,at FROM reviews WHERE product=? ORDER BY at DESC LIMIT 50`).bind(Number(url.searchParams.get('id')) || 0).all()).results);
    if (path === '/api/push/key') return json({ key: (await pushKeys(db)).pub });
    if (path.startsWith('/img/')) {
      const row = await db.prepare(`SELECT * FROM images WHERE id=?`).bind(path.slice(5)).first();
      if (!row) return new Response('Not found', { status: 404 });
      return new Response(new Uint8Array(row.body), { headers: { 'content-type': row.type, 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' } });
    }
    return json({ error: 'Not found' }, 404);
  }
  if (req.method !== 'POST') return json({ error: 'Not allowed' }, 405);
  const origin = req.headers.get('origin');
  if (origin && origin !== url.origin) return json({ error: 'Not allowed' }, 403);

  const admin = path.startsWith('/api/admin/') && path.slice(11);
  if (admin && admin !== 'login' && !(await isAdmin(req, env))) throw new Bad('আবার লগইন করুন', 401);
  if (admin === 'image') return saveImage(req, db);
  let body;
  try { body = JSON.parse(await req.text()); } catch { }
  if (!body || typeof body !== 'object') throw new Bad('তথ্য ঠিক নেই');

  if (path === '/api/orders') return placeOrder(req, db, body, later);
  if (path === '/api/track') {
    await limit(db, req, 'track', 80, 900);
    const o = await findOrder(db, body);
    if (!o) throw new Bad('এই নম্বরে কোনো অর্ডার পাওয়া যায়নি', 404);
    return json(orderOut(o));
  }
  if (path === '/api/review' || path === '/api/push') {
    await limit(db, req, 'track', 80, 900);
    const o = await findOrder(db, body);
    if (!o) throw new Bad('অর্ডারটি পাওয়া যায়নি', 404);
    if (path === '/api/push') await savePush(db, body.endpoint, o.phone);
    else {
      const r = readReview(body, orderOut(o));
      await db.prepare(`INSERT INTO reviews VALUES (?,?,?,?,?,?) ON CONFLICT(order_id, product) DO UPDATE SET stars=excluded.stars, text=excluded.text, at=excluded.at`).bind(o.id, r.product, r.stars, r.text, r.name, now()).run();
    }
    return json({ ok: true });
  }
  if (path === '/api/push/latest') {
    const m = await db.prepare(`SELECT title, body, url FROM push WHERE endpoint=? AND title<>''`).bind(String(body.endpoint)).first();
    return json(m || {});
  }
  if (admin === 'login') return login(req, env, db, body);
  if (admin === 'logout') return json({ ok: true }, 200, { 'set-cookie': cookie(req, '', 0) });
  if (admin && Object.hasOwn(ADMIN, admin)) return json(await ADMIN[admin](db, body, req, later));
  return json({ error: 'Not found' }, 404);
}

export default {
  async fetch(req, env, ctx) {
    const later = p => ctx.waitUntil(p.catch(e => console.error(e)));
    try { return await route(req, env, later); } catch (e) {
      if (e instanceof Bad) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: 'সমস্যা হয়েছে। একটু পরে আবার চেষ্টা করুন।' }, 500);
    }
  },
};
