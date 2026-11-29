// Read-only: did every customer whose shoes were delivered (Bosta + QP) get
// the "delivered" WhatsApp message? GET /dashboard/delivered-audit?days=7
import { readFileSync, existsSync } from 'node:fs';
import { listRecentDeliveries } from './bosta_list.js';
import { normalizeBosta } from './sales_rows.js';
import { allQpOrders } from './qp_orders.js';
import { qpOutcome } from './qp_ecwid.js';
import { sentRecently, sentFor, autoMark } from './auto_marks.js';
import { store } from './store.js';
import { phoneKeys } from './phones.js';

const TEMPLATE = process.env.DELIVERED_TEMPLATE_NAME || '';
const QP_STATE = process.env.QP_ECWID_FILE || '/var/data/qp_ecwid.json';
const mask = (p) => (p ? '…' + String(p).replace(/\D/g, '').slice(-4) : null);
const cairoDay = (d = new Date()) => d.toLocaleDateString('sv-SE', { timeZone: 'Africa/Cairo' });

export async function deliveredAudit(days = 7) {
  const since = cairoDay(new Date(Date.now() - days * 86400000));
  const tracked = {};
  for (const r of store.list()) if (r.bostaTracking) tracked[String(r.bostaTracking)] = r;
  const out = { template: TEMPLATE || null, since, bosta: [], qp: [] };

  const { deliveries, complete } = await listRecentDeliveries({ sinceDays: days + 5 });
  out.bostaComplete = complete;
  for (const d of deliveries) {
    const n = normalizeBosta(d);
    if (!/delivered/i.test(n.state) || n.type !== 'SEND' || !n.deliveredDate || n.deliveredDate < since) continue;
    const phone = d.receiver?.phone || d.receiver?.secondPhone || '';
    const key = phoneKeys(phone)[0];
    const rec = tracked[n.tracking];
    const sent = key ? sentRecently(`20${key}`, TEMPLATE, days + 5) : false;
    out.bosta.push({ tracking: n.tracking, delivered: n.deliveredDate, cod: n.amount, phone: mask(phone), sent,
      ecwidOrder: rec?.orderId || null, trackStatus: rec?.status || null,
      recTo: mask(rec?.to), recReplied: mask(rec?.repliedBy), recUpdated: rec?.updatedAt || null,
      sentToRec: rec ? sentFor(rec.repliedBy || rec.to) : [], sentToReceiver: key ? sentFor(`20${key}`) : [], mark: rec ? autoMark(rec.orderId) : null,
      why: sent ? null : !rec ? 'مش متتبّع (مالوش أوردر إيكود متربط)' : rec.status !== 'delivered' ? `التتبع لسه شايفه: ${rec.status || rec.lastState || '?'}` : 'اتعلم Delivered بس الرسالة ما اتبعتتش' });
  }

  let qpState = {};
  try { if (existsSync(QP_STATE)) qpState = JSON.parse(readFileSync(QP_STATE, 'utf8')); } catch { /* none */ }
  for (const o of allQpOrders()) {
    const res = qpOutcome(o);
    if (!res || res.kind !== 'delivered' || res.day < since) continue;
    const key = phoneKeys(o.phone)[0];
    const m = (qpState.messaged || {})[String(o.serial)];
    const sent = Boolean(m && !m.failed && !m.skipped) || (key ? sentRecently(`20${key}`, TEMPLATE, days + 5) : false);
    out.qp.push({ serial: String(o.serial), delivered: res.day, cod: Number(o.total_amount) || 0, phone: mask(o.phone), sent,
      why: sent ? null : m?.failed ? `فشل: ${String(m.failed).slice(0, 80)}` : m?.skipped ? `اتخطى: ${m.skipped}` : 'لسه ما اتبعتلوش' });
  }
  out.summary = {
    bosta: { delivered: out.bosta.length, sent: out.bosta.filter((x) => x.sent).length },
    qp: { delivered: out.qp.length, sent: out.qp.filter((x) => x.sent).length },
  };
  return out;
}
