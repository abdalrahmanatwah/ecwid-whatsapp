// Read-only ads check: Meta results today / yesterday / last 7 days (by
// campaign and by ad) next to Ecwid orders placed in the same days.
// GET /dashboard/meta/report

import { searchOrders } from './ecwid.js';

const VERSION = process.env.GRAPH_VERSION || 'v21.0';
const TOKEN = process.env.META_ADS_TOKEN || '';
const ACCOUNT = String(process.env.META_AD_ACCOUNT_ID || '').replace(/^act_/, '');

function act(list, type) {
  const row = (list || []).find((a) => a.action_type === type);
  return row ? Number(row.value) : 0;
}
const PURCHASE = ['omni_purchase', 'offsite_conversion.fb_pixel_purchase', 'purchase'];
function purchases(r) { for (const t of PURCHASE) { const v = act(r.actions, t); if (v) return v; } return 0; }
function value(r) { for (const t of PURCHASE) { const v = act(r.action_values, t); if (v) return v; } return 0; }

async function insights(params) {
  const url = new URL(`https://graph.facebook.com/${VERSION}/act_${ACCOUNT}/insights`);
  url.searchParams.set('fields', 'campaign_name,adset_name,ad_name,ad_id,spend,impressions,reach,frequency,clicks,ctr,cpm,cpc,actions,action_values');
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set('limit', '200');
  url.searchParams.set('access_token', TOKEN);
  const r = await fetch(url);
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(j.error?.message || `HTTP ${r.status}`);
  return (j.data || []).map((x) => ({
    date: x.date_start, campaign: x.campaign_name, adset: x.adset_name, ad: x.ad_name,
    spend: Math.round(Number(x.spend) || 0), impressions: Number(x.impressions) || 0, clicks: Number(x.clicks) || 0,
    ctr: Math.round((Number(x.ctr) || 0) * 100) / 100, cpm: Math.round(Number(x.cpm) || 0),
    reach: Number(x.reach) || 0, frequency: Math.round((Number(x.frequency) || 0) * 100) / 100, cpc: Math.round((Number(x.cpc) || 0) * 10) / 10,
    lpv: act(x.actions, 'landing_page_view'), atc: act(x.actions, 'omni_add_to_cart') || act(x.actions, 'add_to_cart'),
    checkout: act(x.actions, 'omni_initiated_checkout') || act(x.actions, 'initiate_checkout'),
    purchases: purchases(x), value: Math.round(value(x)),
  })).filter((x) => x.spend > 0 || x.purchases > 0);
}

function cairoDay(d = new Date()) { return d.toLocaleDateString('sv-SE', { timeZone: 'Africa/Cairo' }); }

export async function adsReport() {
  if (!TOKEN || !ACCOUNT) throw new Error('Meta not configured');
  const [today, yday, week, campaignsToday] = await Promise.all([
    insights({ level: 'ad', date_preset: 'today' }),
    insights({ level: 'account', date_preset: 'yesterday' }),
    insights({ level: 'account', date_preset: 'last_7d', time_increment: '1' }),
    insights({ level: 'campaign', date_preset: 'today' }),
  ]);
  // Ecwid orders by Cairo day for the last 8 days.
  const from = Math.floor(Date.now() / 1000) - 8 * 86400;
  let orders = [];
  try { orders = await searchOrders(from); } catch (e) { orders = []; }
  const byDay = {};
  for (const o of orders) {
    const d = cairoDay(new Date((o.createTimestamp || 0) * 1000));
    const m = (byDay[d] ||= { orders: 0, total: 0, cancelled: 0 });
    if (/CANCELLED/.test(o.paymentStatus || '') || /RETURNED|WILL_NOT_DELIVER/.test(o.fulfillmentStatus || '')) m.cancelled++;
    m.orders++; m.total += Number(o.total) || 0;
  }
  return { now: new Date().toLocaleString('sv-SE', { timeZone: 'Africa/Cairo' }), campaignsToday, adsToday: today, yesterday: yday[0] || null, last7: week, ecwidByDay: byDay };
}

// Read-only: orders placed on one Cairo day with their items (for margin checks).
export async function ordersOfDay(day) {
  const from = Math.floor(Date.now() / 1000) - 3 * 86400;
  const all = await searchOrders(from);
  return all.filter((o) => cairoDay(new Date((o.createTimestamp || 0) * 1000)) === day).map((o) => ({
    id: o.id, total: o.total, shipping: o.shippingOptionInfo?.shippingRate ?? null, pay: o.paymentStatus, ful: o.fulfillmentStatus,
    items: (o.items || []).map((i) => ({ name: i.name, price: i.price, qty: i.quantity, opts: (i.selectedOptions || []).map((x) => `${x.name}:${x.value}`).join(', ') })),
  }));
}

// Any date range: ?since=2026-12-01&until=2026-12-19&level=account|campaign|adset|ad&daily=1
// plus Ecwid orders placed per day in the same range.
export async function insightsRange({ since, until, level = 'account', daily = true }) {
  const params = { level, time_range: JSON.stringify({ since, until }) };
  if (daily) params.time_increment = '1';
  const rows = await insights(params);
  const from = Math.floor(Date.parse(since + 'T00:00:00+02:00') / 1000);
  const to = Math.floor(Date.parse(until + 'T23:59:59+02:00') / 1000);
  const orders = (await searchOrders(from)).filter((o) => (o.createTimestamp || 0) <= to);
  const byDay = {};
  for (const o of orders) {
    const d = cairoDay(new Date((o.createTimestamp || 0) * 1000));
    const x = (byDay[d] ||= { orders: 0, cancelled: 0, total: 0 });
    x.orders++; x.total += Number(o.total) || 0;
    if (/CANCELLED/.test(o.paymentStatus || '') || o.fulfillmentStatus === 'WILL_NOT_DELIVER') x.cancelled++;
  }
  return { since, until, level, rows, ecwidByDay: byDay };
}
