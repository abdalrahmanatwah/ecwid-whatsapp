// Every Bosta shipment that Bosta reports delivered gets the "delivered"
// WhatsApp message (DELIVERED_TEMPLATE_NAME), read straight from the Bosta
// list — so shipments with no Ecwid order (WhatsApp / phone orders) get it
// too, and a missed send in the order-tracking step is caught here.
//
// Skips a phone that already got that template in the last 4 days (the
// tracking step, the QP sync and the manual-close watcher all record sends).
// First run only remembers what is already delivered: nothing old is sent.
// Every 30 minutes. Status: GET /dashboard/bosta-delivered-msgs/status
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { listRecentDeliveries } from './bosta_list.js';
import { normalizeBosta } from './sales_rows.js';
import { bostaConfigured } from './bosta.js';
import { sendTemplate } from './whatsapp.js';
import { noteSent, sentRecently } from './auto_marks.js';
import { phoneKeys } from './phones.js';

const ENABLED = String(process.env.BOSTA_DELIVERED_MESSAGES ?? 'true').toLowerCase() !== 'false';
const FILE = process.env.BOSTA_DELIVERED_MSGS_FILE || '/var/data/bosta_delivered_msgs.json';
const EVERY_MS = Number(process.env.BOSTA_DELIVERED_MSGS_MINUTES || 30) * 60_000;
const TEMPLATE = process.env.DELIVERED_TEMPLATE_NAME || '';
const LANG = process.env.WHATSAPP_TEMPLATE_LANG || 'ar';
const DAY = 86_400_000;
const DEDUPE_DAYS = Number(process.env.BOSTA_DELIVERED_DEDUPE_DAYS || 4); // same phone + template within this many days → skip

function load() {
  try { if (existsSync(FILE)) return JSON.parse(readFileSync(FILE, 'utf8')); } catch { /* fresh */ }
  return { seeded: false, handled: {}, lastRunAt: null, lastResult: null };
}
function save(s) {
  const cutoff = Date.now() - 60 * DAY;
  for (const [k, v] of Object.entries(s.handled)) if (new Date(v.at).getTime() < cutoff) delete s.handled[k];
  mkdirSync(dirname(FILE), { recursive: true });
  writeFileSync(FILE, JSON.stringify(s));
}

let running = false;
export async function runBostaDeliveredMessages({ force = false, dryRun = false } = {}) {
  if (!ENABLED) return { skipped: 'disabled' };
  if (!TEMPLATE) return { skipped: 'DELIVERED_TEMPLATE_NAME empty' };
  if (!bostaConfigured()) return { skipped: 'Bosta not configured' };
  if (running) return { skipped: 'already running' };
  const s = load();
  if (!force && s.lastRunAt && Date.now() - new Date(s.lastRunAt).getTime() < EVERY_MS) return { skipped: 'throttled' };
  running = true;
  try {
    const { deliveries } = await listRecentDeliveries({ sinceDays: 5 });
    const today = new Date(Date.now() - 2 * DAY).toLocaleDateString('sv-SE', { timeZone: 'Africa/Cairo' });
    const result = { seen: 0, sent: [], already: 0, noPhone: [], failed: [], seeded: 0 };
    for (const d of deliveries) {
      const n = normalizeBosta(d);
      if (!/delivered/i.test(n.state) || n.type !== 'SEND' || !n.deliveredDate) continue;
      result.seen++;
      if (s.handled[n.tracking]) continue;
      if (!s.seeded || n.deliveredDate < today) { s.handled[n.tracking] = { seeded: true, at: new Date().toISOString() }; result.seeded++; continue; }
      const key = phoneKeys(d.receiver?.phone || d.receiver?.secondPhone || '')[0];
      if (!key) { result.noPhone.push(n.tracking); s.handled[n.tracking] = { skipped: 'no phone', at: new Date().toISOString() }; continue; }
      const to = `20${key}`;
      if (sentRecently(to, TEMPLATE, DEDUPE_DAYS)) { result.already++; s.handled[n.tracking] = { skipped: 'sent recently', at: new Date().toISOString() }; continue; }
      if (dryRun) { result.sent.push(n.tracking); continue; }
      try {
        await sendTemplate(to, TEMPLATE, LANG);
        noteSent(to, TEMPLATE);
        result.sent.push(n.tracking);
        s.handled[n.tracking] = { sent: true, at: new Date().toISOString() };
      } catch (e) {
        result.failed.push({ tracking: n.tracking, error: String(e.message).slice(0, 200) });
        s.handled[n.tracking] = { failed: String(e.message).slice(0, 200), at: new Date().toISOString() };
      }
    }
    if (!dryRun) { s.seeded = true; s.lastRunAt = new Date().toISOString(); s.lastResult = result; save(s); }
    return result;
  } finally { running = false; }
}

export async function maybeRunBostaDeliveredMessages() { return runBostaDeliveredMessages(); }

export function bostaDeliveredMsgsStatus() {
  const s = load();
  const recentFailures = Object.entries(s.handled).filter(([, v]) => v.failed).slice(-10).map(([k, v]) => ({ tracking: k, error: v.failed, at: v.at }));
  return { enabled: ENABLED, template: TEMPLATE || null, seeded: s.seeded, lastRunAt: s.lastRunAt, lastResult: s.lastResult, handled: Object.keys(s.handled).length, recentFailures };
}
