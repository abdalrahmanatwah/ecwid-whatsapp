// Writes in each Ecwid order's private (staff-only) notes who shipped it:
// بوسطة (with the tracking number), QP (with the QP order number), or
// مندوب خاص. Runs every 15 minutes over orders changed in the last 60 days.
//
// How the carrier is decided, in this order:
//  1. The order has a Bosta tracking number (on the order, a shipment, or the
//     tracking record) → بوسطة.
//  2. A QP order on the same phone, placed from 1 day before to 10 days after
//     the Ecwid order → QP.
//  3. (Only for orders inside the dates the saved QP orders cover.)
//     The order was marked Delivered by hand (not by the Bosta/QP automation),
//     or it has been Shipped for 12+ hours with no Bosta number and no QP order
//     → مندوب خاص.
// Orders still waiting for a carrier are left for the next run. The note line
// starts with "🚚 اتشحن مع:" and is added once; existing notes are kept.
// GET /dashboard/ship-notes/status · /dashboard/ship-notes/run?dry=1
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { searchOrders, updateOrder } from './ecwid.js';
import { allQpOrders } from './qp_orders.js';
import { isAuto } from './auto_marks.js';
import { store } from './store.js';
import { phoneKeys, ecwidPhones } from './phones.js';
import { recordTouch, rawUpdateMs } from './note_touches.js';
import { notifyShipped } from './shipped_msgs.js';

const ENABLED = String(process.env.SHIP_NOTES ?? 'true').toLowerCase() !== 'false';
const FILE = process.env.SHIP_NOTES_FILE || '/var/data/ship_notes.json';
const EVERY_MS = Number(process.env.SHIP_NOTES_MINUTES || 15) * 60_000;
const LOOKBACK_DAYS = Number(process.env.SHIP_NOTES_DAYS || 60);
const PRIVATE_AFTER_H = 12;
export const MARK = '🚚 اتشحن مع:';
const SHIPPED = new Set(['SHIPPED', 'OUT_FOR_DELIVERY', 'DELIVERED', 'READY_FOR_PICKUP']);
const DAY = 86_400_000;

function load() {
  try { if (existsSync(FILE)) return JSON.parse(readFileSync(FILE, 'utf8')); } catch { /* fresh */ }
  return { done: {}, lastRunAt: null, lastResult: null };
}
function save(s) {
  const cutoff = Date.now() - 90 * DAY;
  for (const [k, v] of Object.entries(s.done)) if (new Date(v.at).getTime() < cutoff) delete s.done[k];
  mkdirSync(dirname(FILE), { recursive: true });
  writeFileSync(FILE, JSON.stringify(s));
}

function trackingOf(order) {
  const t = String(order.trackingNumber || '').trim();
  if (t) return t;
  for (const sh of order.shipments || []) {
    const x = String(sh?.trackingNumber || sh?.tracking_number || '').trim();
    if (x) return x;
  }
  return String(store.get(String(order.id))?.bostaTracking || '');
}

const ts = (o, k) => (o[`${k}Timestamp`] ? o[`${k}Timestamp`] * 1000 : Date.parse(String(o[`${k}Date`] || '').replace(' ', 'T').replace(' +0000', 'Z')) || 0);

function qpFor(order, qpOrders) {
  const mine = new Set(ecwidPhones(order));
  if (!mine.size) return null;
  const placed = ts(order, 'create');
  for (const q of qpOrders) {
    const day = Date.parse(String(q.order_date || q.collected || '').slice(0, 10) + 'T12:00:00Z');
    if (placed && !Number.isNaN(day) && (day < placed - DAY || day > placed + 10 * DAY)) continue;
    for (const k of phoneKeys(q.phone)) if (mine.has(k)) return q;
  }
  return null;
}

// Pure: which carrier line to write for one order, or null to wait.
// qpFrom: first day the saved QP orders cover. Older orders can't be checked
// against QP, so only a Bosta number is trusted for them (no "private" guess).
export function carrierLine(order, { qpOrders = [], auto = () => false, now = Date.now(), qpFrom = null } = {}) {
  const status = String(order.fulfillmentStatus || '');
  if (!SHIPPED.has(status)) return null;
  const tracking = trackingOf(order);
  if (tracking) return `${MARK} بوسطة · ${tracking}`;
  const q = qpFor(order, qpOrders);
  if (q) return `${MARK} QP · ${q.serial}`;
  const placed = ts(order, 'create');
  if (qpFrom && placed && placed < Date.parse(qpFrom + 'T00:00:00Z')) return null;
  if (status === 'DELIVERED' && !auto(String(order.id))) return `${MARK} مندوب خاص`;
  const since = ts(order, 'update');
  if (since && now - since >= PRIVATE_AFTER_H * 3600_000) return `${MARK} مندوب خاص (مفيش رقم بوسطة ولا أوردر QP)`;
  return null;
}

// One-time: notes written before the registry existed (30/11/2026) get a touch
// with "before" = unknown (0), so their bumped update time never counts.
function backfillTouches(s) {
  if (s.touchesBackfilled) return;
  for (const [id, v] of Object.entries(s.done)) if (v.line) recordTouch(id, 0, Date.parse(v.at));
  s.touchesBackfilled = true;
}

let running = false;
export async function runShipNotes({ force = false, dryRun = false, days = LOOKBACK_DAYS } = {}) {
  if (!ENABLED) return { skipped: 'disabled' };
  if (running) return { skipped: 'already running' };
  const s = load();
  backfillTouches(s);
  if (!force && !dryRun && s.lastRunAt && Date.now() - new Date(s.lastRunAt).getTime() < EVERY_MS) return { skipped: 'throttled' };
  running = true;
  try {
    const from = Math.floor((Date.now() - days * DAY) / 1000);
    const orders = await searchOrders(from, undefined, 'updated');
    const qpOrders = allQpOrders();
    const qpFrom = qpOrders.map((q) => String(q.order_date || q.collected || '').slice(0, 10)).filter(Boolean).sort()[0] || null;
    const result = { checked: 0, written: [], waiting: 0, failed: [] };
    for (const o of orders) {
      const id = String(o.id);
      if (s.done[id]) continue;
      const notes = String(o.privateAdminNotes || '');
      if (notes.includes(MARK)) { s.done[id] = { at: new Date().toISOString(), existing: true }; continue; }
      result.checked++;
      const line = carrierLine(o, { qpOrders, auto: isAuto, qpFrom });
      if (!line) { result.waiting++; const st = String(o.fulfillmentStatus || '?'); (result.waitingByStatus ||= {})[st] = (result.waitingByStatus[st] || 0) + 1; continue; }
      if (dryRun) { result.written.push({ order: o.orderNumber || id, line }); continue; }
      try {
        const prev = rawUpdateMs(o);
        await updateOrder(id, { privateAdminNotes: notes ? `${notes}\n${line}` : line });
        recordTouch(id, prev); // so other steps don't read this note as a new event
        s.done[id] = { at: new Date().toISOString(), line };
        result.written.push({ order: o.orderNumber || id, line });
        // First time we see it shipped with Bosta/QP → tell the customer (once).
        const msg = await notifyShipped(o, line);
        if (msg) { s.done[id].shippedMsg = msg; (result.shippedMsgs ||= []).push({ order: o.orderNumber || id, ...msg }); }
      } catch (e) {
        result.failed.push({ order: o.orderNumber || id, error: String(e.message).slice(0, 160) });
      }
    }
    if (!dryRun) { s.lastRunAt = new Date().toISOString(); s.lastResult = result; save(s); }
    return result;
  } finally { running = false; }
}

export async function maybeRunShipNotes() { return runShipNotes(); }
export function shipNotesStatus() {
  const s = load();
  const days = allQpOrders().map((q) => String(q.order_date || q.collected || '').slice(0, 10)).filter(Boolean).sort();
  const shippedMsgs = Object.entries(s.done).filter(([, v]) => v.shippedMsg).map(([id, v]) => ({ order: id, at: v.at, line: v.line, ...v.shippedMsg })).sort((a, b) => (b.at > a.at ? 1 : -1)).slice(0, 30);
  const recentNotes = Object.entries(s.done).filter(([, v]) => v.line).map(([id, v]) => ({ order: id, at: v.at, line: v.line })).sort((a, b) => (b.at > a.at ? 1 : -1)).slice(0, 15);
  return { enabled: ENABLED, days: LOOKBACK_DAYS, qpOrdersFrom: days[0] || null, qpOrdersTo: days[days.length - 1] || null, lastRunAt: s.lastRunAt, lastResult: s.lastResult, done: Object.keys(s.done).length,
    shippedTemplate: process.env.SHIPPED_TEMPLATE_NAME || null, shippedMsgs, recentNotes };
}
