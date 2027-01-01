import fs from 'node:fs';
// Thin wrapper around the Ecwid REST API for the two calls we need:
// fetching an order's details, and updating its status.

const STORE_ID = process.env.ECWID_STORE_ID;
const TOKEN = process.env.ECWID_API_TOKEN;
const BASE = `https://app.ecwid.com/api/v3/${STORE_ID}`;

function authHeaders(extra = {}) {
  return {
    Authorization: `Bearer ${TOKEN}`,
    'Content-Type': 'application/json',
    ...extra,
  };
}

// GET /orders/{orderId} — full order, including customer name/phone and items.
export async function getOrder(orderId) {
  const res = await fetch(`${BASE}/orders/${encodeURIComponent(orderId)}`, {
    headers: authHeaders(),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Ecwid getOrder ${orderId} failed: ${res.status} ${text}`);
  }
  return res.json();
}

// PUT /orders/{orderId} — partial update. Pass e.g. { fulfillmentStatus: 'PROCESSING' }
// or { paymentStatus: 'CANCELLED' }. Ecwid emails the customer about status changes
// according to the store's notification settings.
export async function updateOrder(orderId, body) {
  const res = await fetch(`${BASE}/orders/${encodeURIComponent(orderId)}`, {
    method: 'PUT',
    headers: authHeaders(),
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Ecwid updateOrder ${orderId} failed: ${res.status} ${text}`);
  }
  return res.json(); // { updateCount: 1 }
}

// GET /orders?createdFrom=...&createdTo=... (or updatedFrom/updatedTo) — orders in a
// window (UNIX seconds). toUnix is optional (omit for "from X to now"). dateField picks
// which Ecwid date filter to use: 'created' = order placement date (default, used by the
// poller), 'updated' = last status change date (used by the dashboard to find orders that
// RESOLVED — delivered/returned/cancelled — within a window, regardless of when they were
// originally placed). Pages through results so a busy window never gets truncated at 100.
export async function searchOrders(fromUnix, toUnix, dateField = 'created') {
  const fromKey = dateField === 'updated' ? 'updatedFrom' : 'createdFrom';
  const toKey = dateField === 'updated' ? 'updatedTo' : 'createdTo';
  const limit = 100;
  let offset = 0;
  const all = [];
  while (true) {
    const params = new URLSearchParams({
      [fromKey]: String(fromUnix),
      limit: String(limit),
      offset: String(offset),
      sortBy: 'DATE_ASC',
    });
    if (toUnix) params.set(toKey, String(toUnix));
    const res = await fetch(`${BASE}/orders?${params.toString()}`, { headers: authHeaders() });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Ecwid searchOrders failed: ${res.status} ${text}`);
    }
    const page = await res.json();
    const items = page.items || [];
    all.push(...items);
    if (items.length < limit) break;
    offset += limit;
  }
  return all;
}

// GET /carts — abandoned carts (incomplete checkouts). Returns an array.
export async function searchAbandonedCarts(createdFromUnix) {
  const params = new URLSearchParams({ limit: '100' });
  if (createdFromUnix) params.set('createdFrom', String(createdFromUnix));
  const res = await fetch(`${BASE}/carts?${params.toString()}`, { headers: authHeaders() });
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw new Error(`Ecwid searchCarts failed: ${res.status} ${t.slice(0, 150)}`);
  }
  const data = await res.json();
  return Array.isArray(data.items) ? data.items : [];
}

// GET /products/{id} — used to read a size variation's current stock.
export async function getProduct(productId) {
  const res = await fetch(`${BASE}/products/${productId}`, { headers: authHeaders() });
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw new Error(`Ecwid getProduct ${productId} failed: ${res.status} ${t.slice(0, 120)}`);
  }
  return res.json();
}

// POST /products/{productId}/inventory (or .../combinations/{combinationId}/inventory)
// Adjusts stock by a RELATIVE delta. For a size variation pass its combinationId;
// for a base product pass combinationId = 0/null. Ecwid ignores this for items whose
// stock is "Unlimited", so it's safe to call regardless.
export async function adjustInventory(productId, combinationId, quantityDelta) {
  const path = combinationId
    ? `${BASE}/products/${productId}/combinations/${combinationId}/inventory`
    : `${BASE}/products/${productId}/inventory`;
  const res = await fetch(path, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ quantityDelta }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(
      `Ecwid adjustInventory ${productId}${combinationId ? '/' + combinationId : ''} failed: ${res.status} ${text}`
    );
  }
  return res.json(); // { updateCount: 1 }
}

// Pull a usable phone, name, number and total out of an Ecwid order object.
export function extractOrderInfo(order) {
  const phone =
    order.phone ||
    order.billingPerson?.phone ||
    order.shippingPerson?.phone ||
    order.contactPhone ||
    null;

  const name =
    order.billingPerson?.name ||
    order.shippingPerson?.name ||
    order.customerName ||
    'there';

  const orderNumber = order.orderNumber || order.vendorOrderNumber || order.id;
  const currency = order.currency ? ` ${order.currency}` : '';
  const total = `${order.total != null ? order.total : ''}${currency}`.trim();

  // Build a scannable product list. WhatsApp forbids newlines inside template
  // variables, so each item is prefixed with a bullet on one wrapping line.
  const items = Array.isArray(order.items) ? order.items : [];
  const lines = items.map((it) => {
    const opts = Array.isArray(it.selectedOptions) ? it.selectedOptions : [];
    const optText = opts.length
      ? ' (' + opts.map((o) => `${o.name}: ${o.value}`).join(', ') + ')'
      : '';
    const qty = ` ×${it.quantity || 1}`;
    return `• ${it.name}${optText}${qty}`;
  });
  let products = lines.join('  ') || '-';

  // Safety: keep well within WhatsApp's body length limit. If an order is huge,
  // list as much as fits and note the rest (the total still covers everything).
  const MAX = 900;
  if (products.length > MAX) {
    products = products.slice(0, MAX).replace(/\s+\S*$/, '') + ' …وأصناف أخرى';
  }

  return { phone, name: String(name).split(' ')[0], orderNumber, total, products };
}

// Read-only: all products with price, old (compare-to) price and stock.
export async function listProductPrices() {
  const out = [];
  for (let offset = 0; offset < 2000; offset += 100) {
    const res = await fetch(`${BASE}/products?limit=100&offset=${offset}&responseFields=total,count,items(id,name,price,compareToPrice,quantity,unlimited,inStock,enabled,updated,categoryIds,combinations(quantity,inStock,price,compareToPrice,defaultDisplayedPrice))`, { headers: authHeaders() });
    if (!res.ok) throw new Error(`Ecwid products failed: ${res.status}`);
    const j = await res.json();
    for (const p of j.items || []) {
      const combos = p.combinations || [];
      const stock = combos.length ? combos.reduce((s, c) => s + (Number(c.quantity) || 0), 0) : (p.unlimited ? null : p.quantity ?? null);
      const comboPrices = [...new Set(combos.map((c) => c.price).filter((v) => v != null))];
      out.push({ id: p.id, name: p.name, price: p.price, oldPrice: p.compareToPrice || null, stock, enabled: p.enabled, inStock: p.inStock, updated: p.updated, cats: p.categoryIds || [], combos: combos.length, comboPrices });
    }
    if (offset + (j.count || 0) >= (j.total || 0) || !j.count) break;
  }
  return out;
}

function latestSnapshotPrices() {
  try {
    const dir = process.env.PRICE_SNAPSHOT_DIR || '/var/data/price_snapshots';
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
    if (!files.length) return {};
    const list = JSON.parse(fs.readFileSync(`${dir}/${files[files.length - 1]}`, 'utf8'));
    return Object.fromEntries(list.map((p) => [p.id, p.price]));
  } catch { return {}; }
}

// Storefront list: every enabled, in-stock product, for the home page "all
// products" section. Cached for 10 minutes.
let storefrontCache = { at: 0, items: null };
export async function storefrontProducts() {
  if (storefrontCache.items && Date.now() - storefrontCache.at < 10 * 60_000) return storefrontCache.items;
  const out = [];
  for (let offset = 0; offset < 3000; offset += 100) {
    const res = await fetch(`${BASE}/products?enabled=true&inStock=true&limit=100&offset=${offset}&sortBy=ADDED_TIME_DESC&responseFields=total,count,items(id,name,url,price,compareToPrice,hdThumbnailUrl,thumbnailUrl,imageUrl,ribbon,galleryImages(url,hdThumbnailUrl),inStock,enabled)`, { headers: authHeaders() });
    if (!res.ok) throw new Error(`Ecwid products failed: ${res.status}`);
    const j = await res.json();
    for (const p of j.items || []) {
      if (!p.enabled || p.inStock === false) continue;
      const g = (p.galleryImages || [])[0];
      out.push({ id: p.id, name: p.name, url: p.url, price: p.price, old: p.compareToPrice > p.price ? p.compareToPrice : null,
        img: p.hdThumbnailUrl || p.imageUrl || p.thumbnailUrl || '', img2: g ? (g.hdThumbnailUrl || g.url) : '', ribbon: p.ribbon?.text || '' });
    }
    if (offset + (j.count || 0) >= (j.total || 0) || !j.count) break;
  }
  // Products cheaper now than in the latest saved price snapshot (taken before
  // an offer) are the ones on offer: they go first, newest first; then the rest.
  const before = latestSnapshotPrices();
  // Products added after the snapshot count as on offer when they show a
  // discount (old price above the price), so new arrivals on sale go on top too.
  for (const p of out) p.offer = before[p.id] != null ? Number(p.price) < Number(before[p.id]) : Boolean(p.old && p.old > p.price);
  if ((process.env.HOME_SORT || 'bestsellers') === 'bestsellers') {
    // Best sellers of the last BESTSELLER_DAYS (90) first; ties keep newest first.
    // Most sizes in stock first; then best sellers of the last 90 days; then newest.
    let sold = {}, sizes = {};
    try { sold = await salesByProduct(); } catch (e) { console.warn('[storefront] best sellers unavailable:', e.message); }
    try { sizes = await sizesByProduct(); } catch (e) { console.warn('[storefront] sizes unavailable:', e.message); }
    for (const p of out) { p.sold = sold[p.id] || 0; p.sizes = sizes[p.id] ?? 0; }
    out.sort((a, b) => b.sizes - a.sizes || b.sold - a.sold);
  } else {
    // Owner's pick: these exact prices (e.g. 1,999 / 2,999) come before everything else.
    const top = new Set(String(process.env.TOP_PRICES ?? '1999,2999').split(',').map((x) => Number(x.trim())).filter(Boolean));
    const rank = (p) => (top.has(Math.round(Number(p.price))) ? 0 : p.offer ? 1 : 2);
    out.sort((a, b) => rank(a) - rank(b)); // stable: newest first inside each group
  }
  storefrontCache = { at: Date.now(), items: out };
  return out;
}

// How many sizes each product has in stock (variations with stock > 0 or
// unlimited; a product without variations counts as 1 if in stock). Cached 30 min.
let sizesCache = { at: 0, map: null };
export function countSizes(p) {
  const combos = p.combinations || [];
  if (p.inStock === false) return 0;
  if (!combos.length) {
    // Sizes kept as a plain option: the sizes offered are the option's choices.
    const opt = (p.options || []).find((o) => /size|مقاس/i.test(o.name || ''));
    return opt ? (opt.choices || []).length : 1;
  }
  const sizes = new Set();
  for (const c of combos) {
    const ok = c.unlimited || c.inStock === true || Number(c.quantity) > 0;
    if (!ok) continue;
    const opt = (c.options || []).find((o) => /size|مقاس/i.test(o.name || '')) || (c.options || [])[0];
    sizes.add(opt ? String(opt.value) : String(c.id));
  }
  return sizes.size;
}
export async function sizesByProduct() {
  if (sizesCache.map && Date.now() - sizesCache.at < 30 * 60_000) return sizesCache.map;
  const map = {};
  for (let offset = 0; offset < 3000; offset += 100) {
    const res = await fetch(`${BASE}/products?limit=100&offset=${offset}&responseFields=total,count,items(id,inStock,quantity,unlimited,options(name,choices(text)),combinations(id,inStock,quantity,unlimited,options(name,value)))`, { headers: authHeaders() });
    if (!res.ok) throw new Error(`Ecwid products (sizes) failed: ${res.status}`);
    const j = await res.json();
    for (const p of j.items || []) map[p.id] = countSizes(p);
    if (offset + (j.count || 0) >= (j.total || 0) || !j.count) break;
  }
  sizesCache = { at: Date.now(), map };
  return map;
}

// Pairs sold per product id over the last BESTSELLER_DAYS days (cancelled,
// refused and returned orders don't count). Cached 6 hours.
let soldCache = { at: 0, map: null };
export function countSold(orders) {
  const map = {};
  for (const o of orders) {
    if (/CANCELLED|REFUNDED/.test(String(o.paymentStatus || '')) || ['WILL_NOT_DELIVER', 'RETURNED'].includes(o.fulfillmentStatus)) continue;
    for (const it of o.items || []) if (it.productId) map[it.productId] = (map[it.productId] || 0) + (Number(it.quantity) || 1);
  }
  return map;
}
export async function salesByProduct() {
  if (soldCache.map && Date.now() - soldCache.at < 6 * 3600_000) return soldCache.map;
  const days = Number(process.env.BESTSELLER_DAYS || 90);
  const orders = await searchOrders(Math.floor(Date.now() / 1000) - days * 86400);
  soldCache = { at: Date.now(), map: countSold(orders) };
  return soldCache.map;
}

// When each product was added (Ecwid "created"), as ms. Cached 30 minutes.
let createdCache = { at: 0, map: null };
export async function createdByProduct() {
  if (createdCache.map && Date.now() - createdCache.at < 30 * 60_000) return createdCache.map;
  const map = {};
  for (let offset = 0; offset < 3000; offset += 100) {
    const res = await fetch(`${BASE}/products?limit=100&offset=${offset}&responseFields=total,count,items(id,created,createTimestamp)`, { headers: authHeaders() });
    if (!res.ok) throw new Error(`Ecwid products (created) failed: ${res.status}`);
    const j = await res.json();
    for (const p of j.items || []) map[p.id] = (Number(p.createTimestamp) * 1000) || Date.parse(String(p.created || '').replace(' +0000', 'Z').replace(' ', 'T')) || Number(p.id) || 0;
    if (offset + (j.count || 0) >= (j.total || 0) || !j.count) break;
  }
  createdCache = { at: Date.now(), map };
  return map;
}

export function frontpagePlan(items) {
  const featured = items.filter((p) => Number.isFinite(p.pos) && p.pos >= 0);
  const sorted = featured.slice().sort((a, b) => b.t - a.t || b.id - a.id);
  return sorted.map((p, i) => ({ id: p.id, from: p.pos, to: i + 1 })).filter((x) => x.from !== x.to);
}
async function orderFrontpageNewest({ dryRun = false } = {}) {
  const items = [];
  for (let offset = 0; offset < 3000; offset += 100) {
    const res = await fetch(`${BASE}/products?limit=100&offset=${offset}&responseFields=total,count,items(id,created,createTimestamp,showOnFrontpage)`, { headers: authHeaders() });
    if (!res.ok) throw new Error(`Ecwid products (frontpage) failed: ${res.status}`);
    const j = await res.json();
    for (const p of j.items || []) items.push({ id: p.id, pos: p.showOnFrontpage == null ? -1 : Number(p.showOnFrontpage), t: (Number(p.createTimestamp) * 1000) || Date.parse(String(p.created || '').replace(' +0000', 'Z').replace(' ', 'T')) || p.id });
    if (offset + (j.count || 0) >= (j.total || 0) || !j.count) break;
  }
  const plan = frontpagePlan(items);
  let failed = 0;
  if (!dryRun) for (const x of plan) {
    const u = await fetch(`${BASE}/products/${x.id}`, { method: 'PUT', headers: authHeaders(), body: JSON.stringify({ showOnFrontpage: x.to }) });
    if (!u.ok) failed++;
  }
  return { featured: items.filter((p) => p.pos >= 0).length, moved: plan.length, failed };
}

// Store order mode: "newest" (default, newest products first) or "bestsellers"
// (most sizes in stock, then best sellers). Env STORE_SORT.
export const STORE_SORT = () => (process.env.STORE_SORT || 'newest').toLowerCase();
export function orderIds(ids, mode, { sizes = {}, sold = {}, created = {} } = {}) {
  const rows = ids.map((id, i) => ({ id, i, z: sizes[id] || 0, n: sold[id] || 0, t: created[id] || 0 }));
  if (mode === 'newest') rows.sort((a, b) => b.t - a.t || b.id - a.id);
  else rows.sort((a, b) => b.z - a.z || b.n - a.n || a.i - b.i);
  return rows.map((x) => x.id);
}

// Reorder every category's products on the store by best sellers (last 90 days),
// and set the store to show products in that (owner-defined) order.
export async function sortCategoriesByBestsellers({ dryRun = false } = {}) {
  const mode = STORE_SORT();
  const sold = mode === 'newest' ? {} : await salesByProduct();
  const sizes = mode === 'newest' ? {} : await sizesByProduct();
  const created = mode === 'newest' ? await createdByProduct() : {};
  const cats = await listCategories();
  const out = [];
  for (const c of cats) {
    const r = await fetch(`${BASE}/categories/${c.id}?responseFields=id,name,productIds`, { headers: authHeaders() });
    if (!r.ok) { out.push({ id: c.id, name: c.name, error: `read ${r.status}` }); continue; }
    const ids = (await r.json()).productIds || [];
    const sorted = orderIds(ids, mode, { sizes, sold, created });
    const changed = sorted.some((id, i) => id !== ids[i]);
    const top = sorted.slice(0, 3).map((id) => mode === 'newest' ? `${id}:${new Date(created[id] || 0).toISOString().slice(0, 10)}` : `${id}:${sizes[id] || 0}sz/${sold[id] || 0}`);
    if (changed && !dryRun) {
      const u = await fetch(`${BASE}/categories/${c.id}`, { method: 'PUT', headers: authHeaders(), body: JSON.stringify({ productIds: sorted }) });
      out.push({ id: c.id, name: c.name, products: ids.length, changed, top, ...(u.ok ? {} : { error: `update ${u.status}` }) });
    } else out.push({ id: c.id, name: c.name, products: ids.length, changed, top });
  }
  // The store's front / "all products" listing follows each product's
  // showOnFrontpage position (featured products only): renumber newest first.
  let frontpage = null;
  if (mode === 'newest') frontpage = await orderFrontpageNewest({ dryRun });
  let sortSetting = null;
  if (!dryRun) {
    // Newest: Ecwid's own store-wide "newest first" (covers every listing, incl. "all products").
    const order = mode === 'newest' ? 'ADDED_TIME_DESC' : 'DEFINED_BY_STORE_OWNER';
    const u = await fetch(`${BASE}/profile`, { method: 'PUT', headers: authHeaders(), body: JSON.stringify({ settings: { defaultProductSortOrder: order } }) });
    sortSetting = u.ok ? order : `failed ${u.status}`;
  }
  return { dryRun, mode, sortSetting, frontpage, categories: out };
}

// Runs from the poller once a day (BESTSELLER_SORT=off to stop).
let lastBestsellerSort = 0;
export async function maybeSortCategoriesByBestsellers() {
  if (process.env.BESTSELLER_SORT === 'off') return null;
  if (Date.now() - lastBestsellerSort < Number(process.env.BESTSELLER_SORT_HOURS || 3) * 3600_000) return null;
  lastBestsellerSort = Date.now();
  const r = await sortCategoriesByBestsellers();
  console.log('[bestsellers] categories reordered:', r.categories.filter((c) => c.changed).length, 'sort setting:', r.sortSetting);
  return r;
}

// Read-only: categories (id, name, parent).
export async function listCategories() {
  const res = await fetch(`${BASE}/categories?limit=100&responseFields=items(id,name,parentId,enabled)`, { headers: authHeaders() });
  if (!res.ok) throw new Error(`Ecwid categories failed: ${res.status}`);
  return (await res.json()).items || [];
}
