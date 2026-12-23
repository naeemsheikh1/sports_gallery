// Demo stand-in for the server: everything stays in this browser.
import { settings as s0, products as p0 } from './seed.js';
import { Bad, latin, phoneOf, readOrder, readProduct, readReview, readSettings } from './rules.js';
const KEY = 'sports-gallery-demo-2';
// The sample sale runs two more days from the first visit.
const soon = () => new Date(Date.now() + 54 * 3600e3).toLocaleString('sv-SE', { timeZone: 'Asia/Dhaka' }).slice(0, 16).replace(' ', 'T');
let d = { settings: { ...s0, phone: '01555000000', bkash: '01555000000', vouchers: 'KHELA100, 100, 1500\nSPORTS300, 300, 5000', flashUntil: soon(), policy: 'নমুনা নিয়ম: পণ্য হাতে পাওয়ার ৩ দিনের মধ্যে জানালে সাইজ বদলানো যাবে। পণ্য অব্যবহৃত থাকতে হবে।' }, reviews: [], products: p0.map(p => ({ ...p })), orders: [], images: {}, next: 100 };
const ago = h => Math.floor(Date.now() / 1000) - h * 3600;
const sample = (id, hours, status, name, address, area, pay, trx, note, ...items) => {
  const rows = items.map(([pid, opt, qty]) => { const p = p0.find(p => p.id === pid); return { id: pid, name: p.name, opt, qty, price: p.price }; }), fee = area === 'dhaka' ? 70 : 130;
  return { id, key: 's' + id, code: 'DEMO' + id, at: ago(hours), status, name, phone: '0155500000' + id, address, note, area, pay, trx, items: rows, fee, voucher: '', off: 0, total: rows.reduce((s, i) => s + i.price * i.qty, fee) };
};
d.orders = [
  sample(3, 1, 'new', 'নমুনা ক্রেতা ১', 'মিরপুর, ঢাকা', 'dhaka', 'cod', '', 'বিকেলে ফোন দেবেন', [20, '৪২', 1], [6, '', 1]),
  sample(2, 5, 'confirmed', 'নমুনা ক্রেতা ২', 'সদর, কুমিল্লা', 'outside', 'bkash', 'DEMO123456', '', [25, '২.৫ কেজি', 2]),
  sample(1, 90, 'delivered', 'নমুনা ক্রেতা ৩', 'উত্তরা, ঢাকা', 'dhaka', 'cod', '', '', [15, '', 1], [23, 'L', 2]),
];
d.reviews = [[6, 5, 'বলের সেলাই ভালো, মাঠে ঠিকমতো বাউন্স করে।'], [6, 4, 'ভালো বল, পাম্প আলাদা কিনতে হয়।'], [20, 5, 'সাইজ ঠিক ছিল, পরে আরাম।'], [28, 4, 'ম্যাট পিছলায় না।'], [24, 5, 'র‍্যাকসহ দারুণ সেট।'], [31, 4, 'জায়গা অনেক, চেইন মজবুত।']]
  .map(([product, stars, text], i) => ({ order_id: -i, product, stars, text, name: 'নমুনা রিভিউ', at: ago(30 + i * 40) }));
try { d = JSON.parse(localStorage.getItem(KEY)) || d; } catch { }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(d)); } catch { } };
const copy = x => structuredClone(x);
const byId = list => [...list].sort((a, b) => b.id - a.id);
export const demo = true;
export const shop = async () => copy({ settings: d.settings, products: byId(d.products).filter(p => !p.hidden).map(p => { const r = d.reviews.filter(r => r.product === p.id); return { ...p, votes: r.length, stars: r.reduce((s, x) => s + x.stars, 0) / (r.length || 1) }; }) });
export const order = async b => {
  const same = d.orders.find(o => o.key === b.key);
  if (same) return copy(same);
  const { used, ...o } = readOrder(b, d.products, d.settings);
  for (const p of d.products) p.stock -= used[p.id] || 0;
  const row = { ...o, id: d.next++, key: b.key, code: 'DEMO' + d.next, at: Math.floor(Date.now() / 1000), status: 'new' };
  d.orders.unshift(row); save();
  return copy(row);
};
export const track = async b => {
  const o = d.orders.find(o => o.code === latin(b.code).toUpperCase() && o.phone === phoneOf(b.phone));
  if (!o) throw new Bad('এই নম্বরে কোনো অর্ডার পাওয়া যায়নি', 404);
  return copy(o);
};
export const reviews = async id => copy(d.reviews.filter(r => r.product === id));
export const review = async b => {
  const o = await track(b), r = { ...readReview(b, o), order_id: o.id, at: ago(0) };
  d.reviews = [r, ...d.reviews.filter(x => x.order_id !== r.order_id || x.product !== r.product)]; save();
};
export const admin = async (what, b) => {
  let out = { ok: true };
  if (what === 'data') return copy({ settings: d.settings, products: byId(d.products), orders: d.orders, reviews: d.reviews });
  if (what === 'image') {
    const url = await new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); });
    out = { id: 'i' + d.next++ }; d.images[out.id] = url;
  }
  if (what === 'product') {
    const p = readProduct(b), old = d.products.find(x => x.id === b.id);
    out = old ? Object.assign(old, p, { sample: 0 }) : { ...p, id: d.next++, sample: 0 };
    if (!old) d.products.push(out);
  }
  if (what === 'product-delete') d.products = d.products.filter(p => p.id !== b.id);
  if (what === 'review-delete') d.reviews = d.reviews.filter(r => r.order_id !== b.order_id || r.product !== b.product);
  if (what === 'samples-delete') d.products = d.products.filter(p => !p.sample);
  if (what === 'settings') out = d.settings = readSettings(b);
  if (what === 'order') {
    out = d.orders.find(o => o.id === b.id);
    if (out.status === 'cancelled') throw new Bad('বাতিল অর্ডার আবার চালু করা যায় না', 409);
    out.status = b.status;
    if (b.status === 'cancelled') for (const i of out.items) { const p = d.products.find(p => p.id === i.id); if (p) p.stock += i.qty; }
  }
  save();
  return copy(out);
};
export const imageUrl = id => id.startsWith('s-') ? `photos/${id.slice(2)}.jpg` : d.images[id] || '';
