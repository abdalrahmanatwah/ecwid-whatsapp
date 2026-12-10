// Sends an optional WhatsApp alert to the store owner. Silent no-op if MERCHANT
// isn't set. The owner number is normalized the same way customer numbers are,
// so "+20 102 …", "0102…", "00201…" etc. all work.
//
// WhatsApp only delivers free text if the owner wrote to the bot in the last
// 24h. Outside that window the API still answers OK and the message fails
// later (status webhook, error 131047), so a try/catch never sees it. So:
//  - we remember when the owner last wrote to the bot (webhook → noteMerchantInbound);
//  - inside the window → free text; outside → the approved template
//    MERCHANT_NOTIFY_TEMPLATE_NAME (one body variable);
//  - if a free-text alert still fails with 131047, it's resent via the template.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { sendText, sendTemplate } from './whatsapp.js';
import { normalizePhone } from './phone.js';

const DEFAULT_CC = process.env.DEFAULT_COUNTRY_CODE || '20';
const NOTIFY_TEMPLATE = process.env.MERCHANT_NOTIFY_TEMPLATE_NAME || '';
const NOTIFY_LANG = process.env.MERCHANT_NOTIFY_TEMPLATE_LANG || process.env.WHATSAPP_TEMPLATE_LANG || 'ar';
const FILE = process.env.MERCHANT_NOTIFY_FILE || '/var/data/merchant_notify.json';
const WINDOW_MS = 23 * 3600_000; // a little under 24h, to be safe

function cleanMerchant(raw) {
  let n = normalizePhone(raw, DEFAULT_CC);
  if (!n) return null;
  // Guard against "country code + a leading 0" (e.g. 20 + 010… → 2001…): drop the stray 0.
  if (n.startsWith(DEFAULT_CC + '0')) n = DEFAULT_CC + n.slice(DEFAULT_CC.length + 1);
  return n;
}

const MERCHANT = cleanMerchant(process.env.MERCHANT_WHATSAPP || '');

// Exported so call sites that need GUARANTEED delivery (not dependent on the
// 24h window) can send the owner an approved template directly.
export const merchantNumber = MERCHANT;

function loadState() {
  try { if (existsSync(FILE)) return JSON.parse(readFileSync(FILE, 'utf8')); } catch { /* fresh */ }
  return { lastInbound: null, sent: 0, viaTemplate: 0, failed: 0, lastError: null, lastAt: null };
}
function saveState(s) {
  try { mkdirSync(dirname(FILE), { recursive: true }); writeFileSync(FILE, JSON.stringify(s)); } catch { /* best effort */ }
}
const last4 = (n) => String(n || '').replace(/\D/g, '').slice(-10);

// Webhook: any message from the owner's number reopens the 24h window.
export function noteMerchantInbound(from) {
  if (!MERCHANT || last4(from) !== last4(MERCHANT)) return;
  const s = loadState(); s.lastInbound = new Date().toISOString(); saveState(s);
}
function windowOpen(s) { return s.lastInbound && Date.now() - new Date(s.lastInbound).getTime() < WINDOW_MS; }

// Recent free-text alerts by message id, to resend if WhatsApp fails them later.
const recent = new Map();

async function viaTemplate(text, s) {
  // Template variables can't hold new lines, tabs or 4+ spaces in a row.
  const flat = String(text).replace(/\s*\n+\s*/g, ' · ').replace(/\t/g, ' ').replace(/ {2,}/g, ' ').trim();
  await sendTemplate(MERCHANT, NOTIFY_TEMPLATE, NOTIFY_LANG, [flat.slice(0, 900)]);
  s.viaTemplate++; s.lastAt = new Date().toISOString(); saveState(s);
}

export async function notifyMerchant(text) {
  if (!MERCHANT) return;
  const s = loadState();
  try {
    if (NOTIFY_TEMPLATE && !windowOpen(s)) { await viaTemplate(text, s); return; }
    const r = await sendText(MERCHANT, text);
    const id = r?.messages?.[0]?.id;
    if (id) { recent.set(id, text); if (recent.size > 100) recent.delete(recent.keys().next().value); }
    s.sent++; s.lastAt = new Date().toISOString(); saveState(s);
  } catch (err) {
    s.failed++; s.lastError = String(err.message).slice(0, 200); saveState(s);
    if (!NOTIFY_TEMPLATE) { console.warn('[merchant] notify failed:', err.message); return; }
    try { await viaTemplate(text, s); } catch (e2) { console.warn('[merchant] template alert failed:', e2.message); }
  }
}

// Webhook: a status for one of our messages. If an owner alert failed because
// the 24h window was closed, close it on our side and resend via the template.
export async function noteStatus(st) {
  if (!MERCHANT || st?.status !== 'failed' || last4(st.recipient_id) !== last4(MERCHANT)) return;
  const s = loadState();
  const codes = (st.errors || []).map((e) => e.code);
  s.lastError = (st.errors || []).map((e) => `${e.code} ${e.title}`).join('; ').slice(0, 200);
  s.failed++;
  if (codes.includes(131047)) s.lastInbound = null;
  saveState(s);
  const text = recent.get(st.id);
  if (text && NOTIFY_TEMPLATE && codes.includes(131047)) {
    recent.delete(st.id);
    try { await viaTemplate(text, s); } catch (e) { console.warn('[merchant] resend via template failed:', e.message); }
  }
}

export function merchantNotifyStatus() {
  const s = loadState();
  return { merchantSet: Boolean(MERCHANT), template: NOTIFY_TEMPLATE || null, windowOpen: Boolean(windowOpen(s)), ...s };
}
