// Our own "silent" edits to Ecwid orders (staff notes) change the order's
// update time, and several steps read "updated recently" as "something just
// happened" (hand-delivered → sheet, hand-closed → customer message, shipped
// with tracking → start tracking, dashboard "resolved in this period").
// So every silent edit is recorded here with the order's update time from
// BEFORE the edit, and those steps use effectiveUpdateMs(order) instead of the
// raw update time: if the order's update time is the one our edit produced,
// the previous one counts. A real change after our edit has a later update
// time and counts normally.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const FILE = process.env.NOTE_TOUCHES_FILE || '/var/data/note_touches.json';
const SLACK_MS = 10 * 60_000; // our write → Ecwid's updateDate, allow clock drift
const KEEP_MS = 120 * 86_400_000;

let cache = null;
function load() {
  if (cache) return cache;
  try { cache = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : {}; } catch { cache = {}; }
  return cache;
}
function save() {
  const cut = Date.now() - KEEP_MS;
  for (const [k, v] of Object.entries(cache)) if (v.at < cut) delete cache[k];
  try { mkdirSync(dirname(FILE), { recursive: true }); writeFileSync(FILE, JSON.stringify(cache)); } catch { /* best effort */ }
}

export function rawUpdateMs(o) {
  if (o?.updateTimestamp) return o.updateTimestamp * 1000;
  const t = Date.parse(String(o?.updateDate || '').replace(' ', 'T').replace(' +0000', 'Z'));
  return Number.isNaN(t) ? 0 : t;
}

// Call right after a silent edit; prevMs = the order's update time before it.
export function recordTouch(orderId, prevMs, at = Date.now()) {
  const c = load();
  const old = c[String(orderId)];
  // Keep the original "before" time if we touch the same order twice.
  c[String(orderId)] = { at, prev: old && Math.abs(prevMs - old.at) < SLACK_MS ? old.prev : prevMs };
  save();
}

export function effectiveUpdateMs(o, touches = load()) {
  const u = rawUpdateMs(o);
  const t = touches[String(o?.id)];
  if (t && u && u >= t.at - SLACK_MS && u <= t.at + SLACK_MS) return t.prev || 0;
  return u;
}

// Keep only orders whose real (not note-only) update is at/after sinceMs.
// Orders without any update time (shouldn't happen with Ecwid) are kept.
export function reallyUpdatedSince(orders, sinceMs, touches = load()) {
  return orders.filter((o) => !rawUpdateMs(o) || effectiveUpdateMs(o, touches) >= sinceMs);
}

export function _resetForTests(data = {}) { cache = data; }
