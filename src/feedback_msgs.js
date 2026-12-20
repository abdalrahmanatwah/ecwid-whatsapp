// "How are your shoes doing?" — a WhatsApp check-in about 2 months after an
// order was delivered. Uses the approved template FEEDBACK_TEMPLATE_NAME:
//   body {{1}} first name · {{2}} the shoes (name + size)
//   quick-reply buttons: [0] all good → FB_GOOD_<orderId>, [1] a problem → FB_BAD_<orderId>
// Each order gets it once (and each phone at most once a year). The customer's
// button and any text they write back within 3 days are saved in
// /var/data/feedback.json (owner list: /dashboard/feedback) and a problem is
// sent to the owner.
//
// Env: FEEDBACK_TEMPLATE_NAME (off while empty), FEEDBACK_AFTER_DAYS (60),
// FEEDBACK_WINDOW_DAYS (14: orders placed AFTER..AFTER+WINDOW days ago),
// FEEDBACK_MAX_PER_RUN (40), FEEDBACK_EVERY_HOURS (6).
import fs from 'node:fs';
import path from 'node:path';
import { searchOrders } from './ecwid.js';
import { sendTemplateWithButtons, sendText } from './whatsapp.js';
import { noteSent, sentRecently } from './auto_marks.js';
import { ecwidPhones } from './phones.js';
import { notifyMerchant } from './notify.js';
import { shippedParams } from './shipped_msgs.js';

const TEMPLATE = () => process.env.FEEDBACK_TEMPLATE_NAME || '';
const LANG = process.env.WHATSAPP_TEMPLATE_LANG || 'ar';
const AFTER_DAYS = Number(process.env.FEEDBACK_AFTER_DAYS || 60);
const WINDOW_DAYS = Number(process.env.FEEDBACK_WINDOW_DAYS || 14);
const MAX_PER_RUN = Number(process.env.FEEDBACK_MAX_PER_RUN || 40);
const EVERY_H = Number(process.env.FEEDBACK_EVERY_HOURS || 6);
const FILE = process.env.FEEDBACK_FILE || '/var/data/feedback.json';
const DAY = 86_400_000;

export const GOOD_REPLY = 'مبسوطين جداً إن الشوز عاجبك 🙏❤️ لو تقدر تبعتلنا صورة بيه وإنت لابسه هنفرح بيها جداً، وهتساعد ناس تانية تختار صح.';
export const BAD_REPLY = 'آسفين جداً إن فيه حاجة مش مظبوطة 🙏 اكتبلنا المشكلة بالتفصيل (ولو فيه صورة ابعتها) وهنتواصل معاك ونحلها.';

function load() {
  try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return { sent: {}, replies: [], lastRun: null }; }
}
function save(d) {
  try { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(d, null, 1)); }
  catch (e) { console.warn('[feedback] save failed:', e.message); }
}

const BAD_STATUS = /RETURN|WILL_NOT_DELIVER|CANCEL|REFUND/i;
// Delivered, paid-or-COD orders placed AFTER..AFTER+WINDOW days ago that weren't asked yet.
export function pickOrders(orders, sent, now = Date.now(), after = AFTER_DAYS, windowDays = WINDOW_DAYS) {
  return orders.filter((o) => {
    if (String(o.fulfillmentStatus) !== 'DELIVERED') return false;
    if (BAD_STATUS.test(String(o.paymentStatus)) || BAD_STATUS.test(String(o.fulfillmentStatus))) return false;
    const t = o.createTimestamp ? o.createTimestamp * 1000 : Date.parse(String(o.createDate || '').replace(' ', 'T').replace(' +0000', 'Z'));
    if (!t) return false;
    const age = (now - t) / DAY;
    if (age < after || age > after + windowDays) return false;
    return !sent[String(o.id)];
  });
}

export function feedbackParams(order) {
  const [first, shoes] = shippedParams(order, '');
  return [first, shoes];
}

export async function runFeedback({ dryRun = false, now = Date.now() } = {}) {
  const tpl = TEMPLATE();
  const d = load();
  const from = Math.floor((now - (AFTER_DAYS + WINDOW_DAYS) * DAY) / 1000);
  const to = Math.floor((now - AFTER_DAYS * DAY) / 1000);
  const orders = await searchOrders(from, to);
  const picked = pickOrders(orders, d.sent, now);
  const out = { template: tpl || null, candidates: picked.length, sent: 0, skipped: [], failed: [], preview: [] };
  const seenPhones = new Set();
  for (const o of picked) {
    if (out.sent >= MAX_PER_RUN) break;
    const key = [...ecwidPhones(o)][0];
    if (!key) { out.skipped.push({ id: o.id, why: 'no phone' }); continue; }
    const phone = `20${key}`;
    if (seenPhones.has(phone)) { out.skipped.push({ id: o.id, why: 'same phone in this run' }); continue; }
    seenPhones.add(phone);
    const params = feedbackParams(o);
    if (dryRun || !tpl) { out.preview.push({ id: o.orderNumber || o.id, phone, params }); continue; }
    if (sentRecently(phone, tpl, 365)) { d.sent[String(o.id)] = { at: new Date(now).toISOString(), phone, skipped: 'asked this year' }; continue; }
    try {
      await sendTemplateWithButtons(phone, tpl, LANG, { bodyParams: params, buttonPayloads: [`FB_GOOD_${o.id}`, `FB_BAD_${o.id}`] });
      noteSent(phone, tpl);
      d.sent[String(o.id)] = { at: new Date(now).toISOString(), phone, shoes: params[1], name: params[0] };
      out.sent++;
    } catch (e) {
      out.failed.push({ id: o.id, error: String(e.message).slice(0, 160) });
    }
  }
  if (!dryRun && tpl) { d.lastRun = new Date(now).toISOString(); save(d); }
  return out;
}

let lastAuto = 0;
export async function maybeRunFeedback() {
  if (!TEMPLATE()) return;
  if (Date.now() - lastAuto < EVERY_H * 3600_000) return;
  lastAuto = Date.now();
  const r = await runFeedback();
  if (r.sent || r.failed.length) console.log(`[feedback] sent ${r.sent}, failed ${r.failed.length}, candidates ${r.candidates}`);
}

function entryFor(d, orderId) { return d.sent[String(orderId)] || {}; }

// Template buttons. Returns true when the payload was ours.
export async function handleFeedbackButton(payload, from) {
  const m = String(payload || '').match(/^FB_(GOOD|BAD)_(.+)$/);
  if (!m) return false;
  const good = m[1] === 'GOOD';
  const d = load();
  const e = entryFor(d, m[2]);
  d.replies.push({ at: new Date().toISOString(), orderId: m[2], phone: from, answer: good ? 'good' : 'bad', name: e.name, shoes: e.shoes });
  if (d.sent[m[2]]) d.sent[m[2]].answer = good ? 'good' : 'bad';
  save(d);
  try { await sendText(from, good ? GOOD_REPLY : BAD_REPLY); } catch (err) { console.warn('[feedback] reply failed:', err.message); }
  if (!good) {
    try { await notifyMerchant(`⚠️ عميل عنده مشكلة في الشوز بعد شهرين: ${e.name || ''} ${from} — ${e.shoes || 'أوردر ' + m[2]}`); } catch { /* owner alert is best-effort */ }
  }
  return true;
}

// Text or photo the customer sends within 3 days of being asked (any order of theirs).
export async function noteFeedbackMessage(msg) {
  const from = String(msg?.from || '');
  if (!from) return false;
  const d = load();
  const ask = Object.entries(d.sent).filter(([, s]) => s.phone === from && s.at && !s.skipped)
    .sort((a, b) => b[1].at.localeCompare(a[1].at))[0];
  if (!ask || Date.now() - Date.parse(ask[1].at) > 3 * DAY) return false;
  const text = msg.type === 'text' ? String(msg.text?.body || '') : msg.type === 'image' ? `[صورة] ${msg.image?.caption || ''}` : '';
  if (!text) return false;
  d.replies.push({ at: new Date().toISOString(), orderId: ask[0], phone: from, text: text.slice(0, 1000), name: ask[1].name, shoes: ask[1].shoes, mediaId: msg.image?.id || undefined });
  save(d);
  try { await notifyMerchant(`💬 رد عميل على رسالة «الشوز عامل إيه»: ${ask[1].name || ''} ${from}\n${text.slice(0, 300)}`); } catch { /* best-effort */ }
  return true;
}

export function feedbackStatus() {
  const d = load();
  const sent = Object.values(d.sent).filter((s) => !s.skipped);
  return {
    template: TEMPLATE() || null, lastRun: d.lastRun, asked: sent.length,
    good: sent.filter((s) => s.answer === 'good').length, bad: sent.filter((s) => s.answer === 'bad').length,
    replies: d.replies.slice(-200).reverse(),
  };
}
