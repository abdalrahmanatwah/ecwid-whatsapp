// "Your order is on its way" WhatsApp message, sent once per Ecwid order the
// first time the ship-notes step finds it shipped with Bosta or QP. Uses the
// approved template SHIPPED_TEMPLATE_NAME with body params:
//   {{1}} first name · {{2}} shoes (name + size) · {{3}} order total · {{4}} carrier
// Only orders created in the last SHIPPED_MSG_MAX_AGE_DAYS (default 7) get it,
// so a backfill of old orders never messages old customers.
import { sendTemplate } from './whatsapp.js';
import { noteSent, sentRecently } from './auto_marks.js';
import { ecwidPhones } from './phones.js';

const TEMPLATE = process.env.SHIPPED_TEMPLATE_NAME || '';
const LANG = process.env.WHATSAPP_TEMPLATE_LANG || 'ar';
const MAX_AGE_DAYS = Number(process.env.SHIPPED_MSG_MAX_AGE_DAYS || 7);

export function carrierFromLine(line) {
  const l = String(line || '');
  if (/مندوب خاص/.test(l)) return null;
  if (/QP/i.test(l)) return 'QP Express';
  if (/بوسطة/.test(l)) return 'بوسطة';
  return null;
}

export function shippedParams(order, carrier) {
  const first = String(order.shippingPerson?.name || order.billingPerson?.name || '').trim().split(/\s+/)[0] || 'بحضرتك';
  const shoes = (order.items || []).map((i) => {
    const name = String(i.name || '').replace(/\s*-\s*499K Sneakers\s*$/i, '').trim();
    const size = (i.selectedOptions || []).map((x) => x.value).filter(Boolean).join(' / ');
    return name + (size ? ` (مقاس ${size})` : '') + (i.quantity > 1 ? ` ×${i.quantity}` : '');
  }).join(' + ') || 'الأوردر بتاعك';
  const total = `${Math.round(Number(order.total) || 0).toLocaleString('en-US')} جنيه`;
  return [first, shoes, total, carrier];
}

// Returns what happened, for the ship-notes run result.
export async function notifyShipped(order, line, { dryRun = false } = {}) {
  const carrier = carrierFromLine(line);
  if (!carrier) return null;
  if (!TEMPLATE) return { skipped: 'no SHIPPED_TEMPLATE_NAME' };
  const created = order.createTimestamp ? order.createTimestamp * 1000 : Date.parse(String(order.createDate || '').replace(' ', 'T').replace(' +0000', 'Z')) || 0;
  if (!created || Date.now() - created > MAX_AGE_DAYS * 86_400_000) return { skipped: 'old order' };
  const key = [...ecwidPhones(order)][0];
  if (!key) return { skipped: 'no phone' };
  const to = `20${key}`;
  if (sentRecently(to, TEMPLATE, 2)) return { skipped: 'sent recently' };
  const params = shippedParams(order, carrier);
  if (dryRun) return { wouldSend: params };
  try {
    await sendTemplate(to, TEMPLATE, LANG, params);
    noteSent(to, TEMPLATE);
    return { sent: true };
  } catch (e) {
    return { failed: String(e.message).slice(0, 160) };
  }
}
