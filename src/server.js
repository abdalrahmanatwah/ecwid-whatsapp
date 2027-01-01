import 'dotenv/config';
import { adPost, adPostsByName, adCreativeRaw } from './meta_ads.js';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { updateOrder } from './ecwid.js';
import { sendText, sendTemplate } from './whatsapp.js';
import { store } from './store.js';
import { startPolling } from './poller.js';
import { notifyMerchant, merchantNumber, noteMerchantInbound, noteStatus, merchantNotifyStatus } from './notify.js';
import { dashboardRouter } from './dashboard.js';
import { requireAuth } from './auth.js';
import * as qpOrders from './qp_orders.js';
import { handleCartButton, cartStatus } from './abandoned_carts.js';
import { handleFeedbackButton, noteFeedbackMessage, feedbackStatus, runFeedback } from './feedback_msgs.js';
import { socialProofRouter } from './social_proof.js';
import { sheetSyncRouter } from './sheet_sync.js';
import { markAuto } from './auto_marks.js';
import { runEcwidManualMessages, manualMessagesStatus } from './ecwid_manual_msgs.js';
import { qpEcwidRouter } from './qp_ecwid.js';
import { moneyWebhookRouter, moneyDashboardRouter } from './money.js';
import { moneyData, MONEY_HTML } from './money_page.js';
import { checkBostaEcwid } from './bosta_ecwid_check.js';
import { returnsRouter, returnsDashboardRouter } from './returns.js';
import { trackRouter } from './track.js';
import { homeRouter } from './home_page.js';
import { salesPageRouter, pageUrl, extraLinks, createExtraLink, revokeExtraLink, ensureExtraLink } from './sales_page.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(express.json({ limit: '10mb' }));

// Public read-only sales page behind a private link (/s/<slug>, no login).
app.use('/s', salesPageRouter);

// Personal money log: bank / Vodafone Cash SMS forwarded from the owner's phone (token-protected).
app.use('/webhooks/money', moneyWebhookRouter);

// Return request form for customers (public); requests listed at /dashboard/returns.
app.use('/return', returnsRouter);
// Track-your-order lookup by phone for 499k.org/#track (public, rate-limited).
app.use('/track', trackRouter);
app.use('/dashboard/returns', requireAuth, returnsDashboardRouter);
// Abandoned-cart offers: config + counts (no phones).
app.get('/dashboard/carts', requireAuth, (req, res) => res.json(cartStatus(Number(req.query.days) || 7)));
// 2-month "how are your shoes" check-in: replies list + dry run (?send=1 to send).
app.get('/dashboard/feedback', requireAuth, (_req, res) => res.json(feedbackStatus()));
app.get('/dashboard/feedback/run', requireAuth, async (req, res) => {
  try { res.json(await runFeedback({ dryRun: req.query.send !== '1' })); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
// Count only (no names/phones): how many customers the check-in would reach now.
app.get('/feedback/count', async (_req, res) => {
  try {
    const r = await runFeedback({ dryRun: true });
    res.json({ template: r.template, candidates: r.candidates, wouldSend: r.preview.length, skipped: r.skipped.length });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Social proof: customer photos under the product gallery (widget.js + photos.json public; /admin gated).
app.use('/social-proof', socialProofRouter);

const PORT = process.env.PORT || 3000;
const CONFIRM_STATUS = process.env.CONFIRM_FULFILLMENT_STATUS || 'PROCESSING';
const CANCEL_STATUS = process.env.CANCEL_PAYMENT_STATUS || 'CANCELLED';
const CANCEL_FULFILLMENT_STATUS = process.env.CANCEL_FULFILLMENT_STATUS || 'WILL_NOT_DELIVER';

const CONFIRM_MESSAGE =
  '🎉 تّمام يا صاحبي، تم تأكيد الأوردر بنجاح. ✅\n' +
  'وجاري تجهيزه دلوقتي علشان يجيلك طاير. 🚀 أول ما الشحنة تطلع مع شركة الشحن هتابع معاك علطول. 🚛💨\n' +
  'لو عوزت أي حاجة تانية أنا في الخدمة دايماً! 🫡✨';

const CANCEL_MESSAGE =
  'تم إلغاء الأوردر. لو حصل ده بالخطأ، تقدر تعمل الأوردر تاني أو ترد على الرسالة دي.';

const LANG = process.env.WHATSAPP_TEMPLATE_LANG || 'ar';
// This specific alert ("customer says shipping co. never contacted them") goes
// through an approved template instead of notifyMerchant's free text, since it
// must NOT depend on the 24h customer-service window on the owner's number —
// the whole point is telling the owner about a problem right away.
// Template body: exactly one variable, the order number, e.g.:
//   "تنبيه: العميل بتاع الأوردر رقم {{1}} قال إن شركة الشحن متواصلتش معاه بخصوص التأجيل."
const NOT_CONTACTED_ALERT_TEMPLATE = process.env.NOT_CONTACTED_ALERT_TEMPLATE_NAME || '';

// Replies to the Postponed template's "تم التواصل" / "لم يتم التواصل" buttons.
const CONTACTED_MESSAGE = 'تمام، شكرًا لتأكيدك 🙏 لو احتجت أي حاجة تانية أنا موجود.';
const NOT_CONTACTED_MESSAGE =
  'تمام، آسفين على الإزعاج 🙏 جاري حل المشكلة مع شركة الشحن دلوقتي وهنرجعلك بأقرب وقت.';

// Health check
app.get('/health', (_req, res) => res.send('Ecwid → WhatsApp order confirmation: running'));
app.use(homeRouter); // home page with a button per system page

/* ------------------------------------------------------------------ *
 * Dashboard: Bosta delivery rate, earnings, undelivered orders, etc.  *
 * Both the page and its API are behind Basic Auth (DASHBOARD_PASSWORD)*
 * ------------------------------------------------------------------ */
app.use('/dashboard/sheet-sync', requireAuth, sheetSyncRouter);
// Are Bosta deliveries marked Delivered on Ecwid? ?days=21, &fix=1 to mark them.
app.get('/dashboard/incident/orders-info', requireAuth, async (req, res) => {
  try {
    const { getOrder } = await import('./ecwid.js');
    const { isAuto } = await import('./auto_marks.js');
    const ids = String(req.query.ids || '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 80);
    const out = [];
    for (const id of ids) {
      try {
        const o = await getOrder(id);
        const note = String(o.privateAdminNotes || '').split('\n').find((l) => l.includes('🚚')) || null;
        out.push({ id, created: String(o.createDate || '').slice(0, 10), updated: String(o.updateDate || '').slice(0, 16), ful: o.fulfillmentStatus, tracking: o.trackingNumber || null, auto: isAuto(id), note });
      } catch (e) { out.push({ id, error: e.message.slice(0, 80) }); }
    }
    res.json(out);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/dashboard/incident/since', requireAuth, async (req, res) => {
  try {
    const since = String(req.query.since || '2026-11-30T20:10:00Z');
    const { sentSince } = await import('./auto_marks.js');
    const { store } = await import('./store.js');
    const recs = store.list().filter((r) => (r.trackingFoundAt && r.trackingFoundAt >= since) || (r.updatedAt && r.updatedAt >= since))
      .map((r) => ({ order: r.orderNumber || r.orderId, status: r.status, adopted: Boolean(r.adopted), found: r.trackingFoundAt || null, updated: r.updatedAt, last: r.lastState || null }));
    res.json({ since, templatesSent: sentSince(since), trackingRecords: recs });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/dashboard/incident/manual-msgs', requireAuth, async (_req, res) => {
  try {
    const fs = await import('node:fs');
    const f = process.env.ECWID_MANUAL_MSGS_FILE || '/var/data/ecwid_manual_msgs.json';
    const s = JSON.parse(fs.readFileSync(f, 'utf8'));
    const recent = Object.entries(s.handled).filter(([, v]) => Date.now() - Date.parse(v.at) < 6 * 3600e3);
    res.json({ lastRunAt: s.lastRunAt, lastResult: s.lastResult, recent });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/dashboard/ship-notes/status', requireAuth, async (_req, res) => { const m = await import('./ship_notes.js'); res.json(m.shipNotesStatus()); });
app.get('/dashboard/ship-notes/run', requireAuth, async (req, res) => {
  try { const m = await import('./ship_notes.js'); res.json(await m.runShipNotes({ force: true, dryRun: req.query.dry === '1', ...(req.query.days ? { days: Math.min(120, Number(req.query.days)) } : {}) })); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/dashboard/merchant-notify/status', requireAuth, (_req, res) => res.json(merchantNotifyStatus()));
app.get('/dashboard/bosta-delivered-msgs/status', requireAuth, async (_req, res) => {
  const { bostaDeliveredMsgsStatus } = await import('./bosta_delivered_msgs.js'); res.json(bostaDeliveredMsgsStatus());
});
app.get('/dashboard/delivered-audit', requireAuth, async (req, res) => {
  try { const { deliveredAudit } = await import('./delivered_audit.js'); res.json(await deliveredAudit(Math.min(30, Number(req.query.days) || 7))); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/dashboard/ecwid/price-snapshot', requireAuth, async (req, res) => {
  try { const { snapshotPrices } = await import('./price_snapshot.js'); res.json(await snapshotPrices(String(req.query.label || ''))); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/dashboard/ecwid/categories', requireAuth, async (_req, res) => {
  try { const { listCategories } = await import('./ecwid.js'); res.json(await listCategories()); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/dashboard/ecwid/prices', requireAuth, async (_req, res) => {
  try { const { listProductPrices } = await import('./ecwid.js'); res.json(await listProductPrices()); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/dashboard/ecwid/orders-of-day', requireAuth, async (req, res) => {
  try { const { ordersOfDay } = await import('./ads_report.js'); res.json(await ordersOfDay(String(req.query.day || new Date().toLocaleDateString('sv-SE', { timeZone: 'Africa/Cairo' })))); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/dashboard/meta/insights', requireAuth, async (req, res) => {
  try {
    const { insightsRange } = await import('./ads_report.js');
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Africa/Cairo' });
    res.json(await insightsRange({ since: String(req.query.since || today), until: String(req.query.until || today), level: String(req.query.level || 'account'), daily: req.query.daily !== '0' }));
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/dashboard/ecwid/bestsellers', requireAuth, async (req, res) => {
  try { const { sortCategoriesByBestsellers } = await import('./ecwid.js'); res.json(await sortCategoriesByBestsellers({ dryRun: req.query.apply !== '1' })); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/dashboard/meta/report', requireAuth, async (_req, res) => {
  try { const { adsReport } = await import('./ads_report.js'); res.json(await adsReport()); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/dashboard/meta/ad-post', requireAuth, async (req, res) => {
  try { res.json(req.query.raw ? await adCreativeRaw(String(req.query.id || '')) : (req.query.name || req.query.campaign) ? await adPostsByName(req.query.name, req.query.campaign) : await adPost(String(req.query.id || ''))); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/dashboard/bosta-ecwid/check', requireAuth, async (req, res) => {
  try { res.json(await checkBostaEcwid({ days: Math.min(60, Number(req.query.days) || 21), fix: req.query.fix === '1' })); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/dashboard/money', requireAuth, (_req, res) => res.type('html').set('Cache-Control', 'no-store').send(MONEY_HTML));
app.get('/dashboard/money/data.json', requireAuth, async (_req, res) => {
  try { res.set('Cache-Control', 'no-store').json(await moneyData()); } catch (e) { res.status(500).json({ error: e.message }); }
});
app.use('/dashboard/money', requireAuth, moneyDashboardRouter);
app.get('/dashboard/sales-page-link', requireAuth, (_req, res) => res.json({ url: pageUrl(), extra: extraLinks() }));
// New private link to the same sales page (?name=...), sent on WhatsApp.
app.get('/dashboard/sales-page-link/new', requireAuth, (req, res) => res.json(createExtraLink(req.query.name || undefined)));
// Turn off one extra link (?slug=...). The original link can't be revoked here.
app.get('/dashboard/sales-page-link/revoke', requireAuth, (req, res) => res.json({ removed: revokeExtraLink(String(req.query.slug || '')) }));
app.get('/dashboard/ecwid-messages/status', requireAuth, (_req, res) => res.json(manualMessagesStatus()));
app.get('/dashboard/ecwid-messages/run', requireAuth, async (req, res) => {
  try { res.json(await runEcwidManualMessages({ force: true, dryRun: req.query.dry === '1' })); } catch (e) { res.status(500).json({ error: e.message }); }
});
app.use('/dashboard/qp-ecwid', requireAuth, qpEcwidRouter); // QP delivered → Ecwid Delivered + Paid
app.use('/dashboard', requireAuth, dashboardRouter);
app.get('/dashboard', requireAuth, (_req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'dashboard.html'));
});

/* ------------------------------------------------------------------ *
 * QP Express: separate order-tracking section, not mixed with Bosta.  *
 * Ingest is called by our own local Playwright sync script only —     *
 * protected by a shared-secret bearer token (QP_INGEST_TOKEN), not    *
 * Basic Auth, since it's a machine-to-machine call, not a browser.    *
 * The read routes (list/summary) are unauthenticated for now, same    *
 * trust level as the rest of this service's internal API surface.     *
 * ------------------------------------------------------------------ */
app.post('/webhooks/qp-orders', express.json({ limit: '10mb' }), qpOrders.handleIngest);
app.get('/api/qp/orders', qpOrders.handleList);
app.get('/api/qp/summary', qpOrders.handleSummary);

/* ------------------------------------------------------------------ *
 * WhatsApp webhook verification (Meta calls this once during setup)   *
 * ------------------------------------------------------------------ */
app.get('/webhooks/whatsapp', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  if (mode === 'subscribe' && token === process.env.WHATSAPP_VERIFY_TOKEN) {
    return res.status(200).send(challenge);
  }
  return res.sendStatus(403);
});

/* ------------------------------------------------------------------ *
 * WhatsApp webhook: customer tapped Confirm or Cancel                 *
 * ------------------------------------------------------------------ */
app.post('/webhooks/whatsapp', async (req, res) => {
  res.sendStatus(200); // ack immediately

  try {
    const entries = req.body?.entry || [];
    for (const entry of entries) {
      for (const change of entry.changes || []) {
        // Delivery status updates (sent / delivered / read / failed). A "failed"
        // status carries the reason WhatsApp didn't deliver — quality limits, etc.
        for (const st of change.value?.statuses || []) {
          try { await noteStatus(st); } catch (e) { console.warn('[merchant] status note failed:', e.message); }
          if (st.status === 'failed') {
            const errs = (st.errors || [])
              .map((e) => `${e.code} ${e.title}${e.error_data?.details ? ' — ' + e.error_data.details : ''}`)
              .join('; ');
            console.warn(`[whatsapp] to ${st.recipient_id} FAILED: ${errs || 'unknown reason'}`);
          } else if (st.status === 'sent' || st.status === 'delivered') {
            console.log(`[whatsapp] to ${st.recipient_id}: ${st.status}`);
          }
        }

        const messages = change.value?.messages || [];
        for (const msg of messages) {
          noteMerchantInbound(msg.from); // the owner wrote → free-text alerts work for 24h
          const payload = extractButtonPayload(msg);
          if (!payload) {
            // A text/photo answer to the 2-month "how are your shoes" message.
            try { await noteFeedbackMessage(msg); } catch (e) { console.warn('[feedback] note failed:', e.message); }
            continue;
          }
          try {
            if (await handleFeedbackButton(payload, msg.from)) continue;
          } catch (e) {
            console.error('[whatsapp] feedback button handler error:', e.message);
            continue;
          }

          // Abandoned-cart offer buttons (CART_CONFIRM_<cartId> / CART_CANCEL_<cartId>).
          // Handled in abandoned_carts.js; returns true when it recognized the payload.
          try {
            if (await handleCartButton(payload, msg.from)) continue;
          } catch (e) {
            console.error('[whatsapp] cart button handler error:', e.message);
            continue;
          }

          const { action, orderId } = parsePayload(payload);
          if (!action || !orderId) continue;

          await handleReply({ action, orderId, from: msg.from });
        }
      }
    }
  } catch (err) {
    console.error('[whatsapp] handler error:', err.message);
  }
});

// Template quick-reply buttons arrive as type "button"; interactive (non-template)
// buttons arrive as type "interactive" / button_reply. Handle both.
function extractButtonPayload(msg) {
  if (msg.type === 'button' && msg.button?.payload) return msg.button.payload;
  if (msg.type === 'interactive' && msg.interactive?.button_reply?.id) {
    return msg.interactive.button_reply.id;
  }
  return null;
}

// NOT_CONTACTED_ is checked before CONTACTED_ purely for clarity — their
// prefixes don't actually overlap (different first letters), so order here
// doesn't matter, but keeping the longer/more-specific one first avoids any
// future foot-gun if a payload naming scheme ever gets close to another.
function parsePayload(payload) {
  if (payload.startsWith('CONFIRM_')) return { action: 'confirm', orderId: payload.slice(8) };
  if (payload.startsWith('CANCEL_')) return { action: 'cancel', orderId: payload.slice(7) };
  if (payload.startsWith('NOT_CONTACTED_')) return { action: 'not_contacted', orderId: payload.slice(14) };
  if (payload.startsWith('CONTACTED_')) return { action: 'contacted', orderId: payload.slice(10) };
  return {};
}

async function handleReply({ action, orderId, from }) {
  const rec = store.get(orderId) || {};
  const status = rec.status;

  if (action === 'confirm') {
    // Confirm only acts on a fresh order. If already confirmed or cancelled, do nothing.
    if (status && status !== 'poll_sent') {
      console.log(`[reply] order ${orderId} is '${status}', ignoring confirm`);
      return;
    }
    await updateOrder(orderId, { fulfillmentStatus: CONFIRM_STATUS });
    store.upsert(orderId, { status: 'confirmed', confirmedAt: new Date().toISOString(), repliedBy: from });
    await sendText(from, CONFIRM_MESSAGE);
    await notifyMerchant(`✅ Order ${orderId} CONFIRMED — set to Processing.`);
    console.log(`[reply] order ${orderId} confirmed → Processing`);
    return;
  }

  if (action === 'cancel') {
    if (status === 'cancelled') {
      console.log(`[reply] order ${orderId} already cancelled, ignoring`);
      return;
    }
    // Cancel cleanly — including after a confirm (customer changed their mind).
    markAuto(orderId, 'cancelled'); // the customer cancelled — no "why did you refuse" message
    await updateOrder(orderId, { paymentStatus: CANCEL_STATUS, fulfillmentStatus: CANCEL_FULFILLMENT_STATUS });
    store.upsert(orderId, { status: 'cancelled', repliedBy: from });
    await sendText(from, CANCEL_MESSAGE);
    await notifyMerchant(`❌ Order ${orderId} was CANCELLED by the customer.`);
    console.log(`[reply] order ${orderId} cancelled`);
    return;
  }

  // Reply to the Postponed template: did the shipping company actually
  // contact the customer about the new delivery date? Doesn't touch the
  // order's tracking `status` — just records the answer and replies.
  if (action === 'contacted') {
    store.upsert(orderId, { postponedContact: 'contacted', postponedContactAt: new Date().toISOString(), repliedBy: from });
    await sendText(from, CONTACTED_MESSAGE);
    console.log(`[reply] order ${orderId} postponed-contact: customer confirms contacted`);
    return;
  }

  if (action === 'not_contacted') {
    store.upsert(orderId, { postponedContact: 'not_contacted', postponedContactAt: new Date().toISOString(), repliedBy: from });
    await sendText(from, NOT_CONTACTED_MESSAGE);

    // Approved template (order_postponed_owner_alert_1), not notifyMerchant's
    // free text — this alert must land right away regardless of whether the
    // owner's number has an open 24h window.
    if (NOT_CONTACTED_ALERT_TEMPLATE && merchantNumber) {
      try {
        await sendTemplate(merchantNumber, NOT_CONTACTED_ALERT_TEMPLATE, LANG, [rec.orderNumber || orderId]);
      } catch (e) {
        console.warn(`[reply] owner alert template failed for ${orderId}:`, e.message);
      }
    } else {
      // Fallback so nothing silently disappears if the template name/number isn't set yet.
      await notifyMerchant(`📞 Order ${orderId}: customer says the shipping company did NOT contact them about the postponement — please follow up with Bosta.`);
    }
    console.log(`[reply] order ${orderId} postponed-contact: customer says NOT contacted — merchant alerted`);
    return;
  }
}

app.listen(PORT, () => {
  pageUrl(); // creates the private sales-page link on first boot (sent on WhatsApp)
  ensureExtraLink(); // and a second link to the same page (sent on WhatsApp)
  console.log(`Listening on :${PORT}`);
  const interval = Number(process.env.POLL_INTERVAL_SECONDS || 60);
  startPolling(interval);
});
