// Ecwid → Bosta tracking bridge (for manual shipping).
//
// You create the Bosta shipment yourself and put its tracking number on the
// Ecwid order. This watches your confirmed (Processing) orders, picks up that
// tracking number from Ecwid, then polls Bosta for the delivery's status and
// sends the follow-up messages:
//   Delivered  → 100 EGP photo offer
//   Exception  → rejection-reason (size fix, etc.)
//   Postponed  → "your order was postponed to another day" notice
//
// Two throttled phases per order, and it gives up after a cap so it never polls
// forever. Never throws.

import { getOrder, updateOrder, adjustInventory, searchOrders } from './ecwid.js';
import { getDeliveryState, bostaConfigured } from './bosta.js';
import { sendTemplate, sendTemplateWithButtons } from './whatsapp.js';
import { markAuto, noteSent } from './auto_marks.js';
import { normalizePhone } from './phone.js';
import { store } from './store.js';
import { reallyUpdatedSince } from './note_touches.js';
import { notifyMerchant } from './notify.js';
import { itemsText } from './order_text.js';

const COUNTRY = process.env.DEFAULT_COUNTRY_CODE || '20';
// Your own number — gets a direct WhatsApp ping when an order gets postponed
// for a SECOND time (or more), on top of the normal notifyMerchant alert.
// Sent via an approved template (not free text), so it's not limited by the
// 24h customer-service window. Create the template in Meta Business Manager
// with exactly two body variables — {{1}} order number, {{2}} Bosta status
// text — and put its name in OWNER_ALERT_TEMPLATE_NAME.
const MERCHANT_ALERT_NUMBER = normalizePhone(process.env.MERCHANT_ALERT_PHONE || '01007642764', COUNTRY);
const OWNER_ALERT_TEMPLATE = process.env.OWNER_ALERT_TEMPLATE_NAME || '';

const DELIVERED_TEMPLATE = process.env.DELIVERED_TEMPLATE_NAME || '';
const REJECTED_TEMPLATE = process.env.REJECTED_TEMPLATE_NAME || '';
// Sent when Bosta reports the delivery was pushed to another day. Needs its own
// approved WhatsApp template (create/approve it in Meta Business Manager first),
// since this can fire outside the 24h customer-service window.
const POSTPONED_TEMPLATE = process.env.POSTPONED_TEMPLATE_NAME || '';
// Sent to the CUSTOMER when an order gets auto-cancelled after a 2nd
// postponement. Approved template (not sendText), since this fires from the
// background poller — not from the customer tapping a button — so there's no
// guaranteed-open 24h window to rely on.
const POSTPONED_CANCEL_TEMPLATE = process.env.POSTPONED_CANCEL_TEMPLATE_NAME || '';
const LANG = process.env.WHATSAPP_TEMPLATE_LANG || 'ar';
const LOOK_EVERY_MS = Number(process.env.TRACK_LOOK_INTERVAL_MINUTES || 10) * 60_000;
const STATUS_EVERY_MS = Number(process.env.BOSTA_STATUS_INTERVAL_MINUTES || 20) * 60_000;
const LOOK_MAX_DAYS = Number(process.env.TRACK_LOOK_MAX_DAYS || 14); // stop waiting for a tracking number
const STATUS_MAX_DAYS = Number(process.env.FOLLOWUP_MAX_DAYS || 21); // stop polling status
const DELIVERED_STATUS = process.env.DELIVERED_FULFILLMENT_STATUS || 'DELIVERED';
const RETURNED_STATUS = process.env.RETURNED_FULFILLMENT_STATUS || 'RETURNED';
const CANCEL_STATUS = process.env.CANCEL_PAYMENT_STATUS || 'CANCELLED';
// Delivered cash-on-delivery orders are paid: set together with Delivered.
const PAID_STATUS = process.env.PAID_PAYMENT_STATUS || 'PAID';
const CANCEL_FULFILLMENT_STATUS = process.env.CANCEL_FULFILLMENT_STATUS || 'WILL_NOT_DELIVER';

// How often to send the "orders still waiting for a tracking number" digest,
// and how old a confirmed order must be before it shows up in that digest
// (so brand-new confirmations don't nag you within minutes).
const TRACKING_REMINDER_EVERY_MS = Number(process.env.TRACKING_REMINDER_INTERVAL_HOURS || 24) * 3_600_000;
const TRACKING_REMINDER_MIN_AGE_HOURS = Number(process.env.TRACKING_REMINDER_MIN_AGE_HOURS || 12);

// Guard against counting the SAME postponement twice (e.g. Bosta's detail text
// flickers to a bare "Exception" between two polls).
const POSTPONE_RECOUNT_GUARD_MS = 12 * 3_600_000;

const ms = (iso) => (iso ? Date.now() - new Date(iso).getTime() : Infinity);
const days = (iso) => (iso ? (Date.now() - new Date(iso).getTime()) / 86_400_000 : 0);
const hours = (iso) => (iso ? (Date.now() - new Date(iso).getTime()) / 3_600_000 : 0);

// Statuses meaning "confirmed, still waiting for a tracking number" — includes
// leftovers from the old auto-ship version (ship_failed, dry_run, ship_skipped_multi).
const AWAITING_TRACKING = new Set(['confirmed', 'confirmed_noship', 'ship_failed', 'dry_run', 'ship_skipped_multi']);
const isDelivered = (v) => /\bdelivered\b/i.test(v);
const isCanceled = (v) => /\bcancel/i.test(v);
const isReturned = (v) => /\breturned\b/i.test(v);
const needsAction = (v) => /\bexception\b|awaiting/i.test(v);

// Bosta lumps several very different situations under the SAME coarse state
// ("Exception", code 47): the delivery got postponed to another day, OR the
// customer refused to receive it, OR something else entirely. The only way to
// tell them apart is the more specific `detail` text getDeliveryState()
// returns (from Bosta's maskedState field) — things like:
//   "Postponed - the client requested postponement for another day"
//   "Cancellation - the customer refuses to receive the shipment"
// These patterns are confirmed from real orders; override via env if Bosta's
// wording ever changes. Arabic wording is included in case Bosta returns the
// state text in Arabic.
const POSTPONED_PATTERN = new RegExp(
  process.env.POSTPONED_STATUS_PATTERN ||
    'postpon|reschedul|تأجيل|تاجيل|مؤجل|إعادة جدولة|اعادة جدولة',
  'i'
);
const isPostponed = (v) => POSTPONED_PATTERN.test(v);

const CUSTOMER_REFUSED_PATTERN = new RegExp(
  process.env.CUSTOMER_REFUSED_STATUS_PATTERN || 'refuses to receive|customer refus',
  'i'
);
const isCustomerRefused = (v) => CUSTOMER_REFUSED_PATTERN.test(v);

// Ecwid stores tracking on the order's `shipments` array (newer model) and/or the
// legacy top-level `trackingNumber`. Check both.
function extractTracking(order) {
  let tn = String(order.trackingNumber || '').trim();
  if (tn) return tn;
  if (Array.isArray(order.shipments)) {
    for (const s of order.shipments) {
      const t = String(s?.trackingNumber || s?.tracking_number || '').trim();
      if (t) return t;
    }
  }
  return '';
}

// Send a template but never throw — a failed/unapproved template must not block
// the order from being marked done (otherwise it retries forever).
// Logs WHY nothing was sent when the template env var is empty or there's no
// customer number.
async function trySend(customer, template, lang, orderId) {
  if (!template || !customer) {
    console.warn(`[track] message NOT sent for ${orderId}: ${!template ? 'template env var is empty' : 'no customer number on the order'}`);
    return false;
  }
  try { await sendTemplate(customer, template, lang); noteSent(customer, template); return true; }
  catch (e) { console.warn(`[track] message send failed for ${orderId} (template ${template}):`, e.message); return false; }
}

// Postponed template has two quick-reply buttons: "تم التواصل" / "لم يتم
// التواصل" (did the shipping company actually contact the customer about the
// new date?). Payloads carry the order ID so server.js's webhook knows which
// order the tap belongs to — handled there in CONTACTED_ / NOT_CONTACTED_.
async function trySendPostponed(customer, orderNumber, orderId) {
  if (!POSTPONED_TEMPLATE || !customer) {
    console.warn(`[track] postponed message NOT sent for ${orderId}: ${!POSTPONED_TEMPLATE ? 'POSTPONED_TEMPLATE_NAME is empty' : 'no customer number on the order'}`);
    return false;
  }
  try {
    await sendTemplateWithButtons(customer, POSTPONED_TEMPLATE, LANG, {
      bodyParams: [orderNumber || orderId],
      buttonPayloads: [`CONTACTED_${orderId}`, `NOT_CONTACTED_${orderId}`],
    });
    return true;
  } catch (e) {
    console.warn(`[track] postponed message send failed for ${orderId} (template ${POSTPONED_TEMPLATE}):`, e.message);
    return false;
  }
}

// On a return, add every line item's quantity back to its size's stock in Ecwid.
// Uses the order's own data (product + selected size), so no package text is parsed.
// Never throws — a stock hiccup must not block the order from being marked returned.
export async function restockOrder(orderId) {
  let order;
  try {
    order = await getOrder(orderId);
  } catch (e) {
    console.warn(`[stock] couldn't read order ${orderId} to restock:`, e.message);
    return;
  }
  const items = Array.isArray(order.items) ? order.items : [];
  for (const it of items) {
    const pid = it.productId;
    const cid = it.combinationId || 0; // variation id; 0 ⇒ base product
    const qty = it.quantity || 1;
    if (!pid) continue;
    const where = (it.selectedOptions || []).map((o) => `${o.name}: ${o.value}`).join(', ');
    try {
      await adjustInventory(pid, cid || null, qty);
      console.log(`[stock] restocked +${qty} → ${it.name}${where ? ' (' + where + ')' : ''}${cid ? ' [comb ' + cid + ']' : ' [base product]'}`);
    } catch (e) {
      console.warn(`[stock] restock failed for "${it.name}"${where ? ' (' + where + ')' : ''} in ${orderId}:`, e.message);
    }
  }
}

// ---------------------------------------------------------------------------
// Daily digest: orders that are confirmed but still have no Bosta tracking
// number on the Ecwid order. These are the ones that silently fall through
// the cracks (delivered in Bosta but never linked here because no tracking
// was assigned). Self-throttled to run once per TRACKING_REMINDER_EVERY_MS.
// ---------------------------------------------------------------------------
export async function remindAwaitingTracking() {
  const lastSent = store.getMeta('lastTrackingReminderUnix');
  const nowUnix = Math.floor(Date.now() / 1000);
  if (lastSent && (nowUnix - lastSent) * 1000 < TRACKING_REMINDER_EVERY_MS) return;

  // Collect every order still waiting for a tracking number:
  //  - AWAITING_TRACKING statuses with no bostaTracking yet, older than the
  //    min-age grace window (so a just-confirmed order doesn't nag immediately)
  //  - orders that already gave up waiting ('no_tracking')
  const waiting = [];
  for (const rec of store.list()) {
    const isAwaiting = AWAITING_TRACKING.has(rec.status) && !rec.bostaTracking;
    const gaveUp = rec.status === 'no_tracking';
    if (!isAwaiting && !gaveUp) continue;

    // Age from confirmation (fall back to any timestamp we have).
    const ageRef = rec.confirmedAt || rec.updatedAt || rec.firstFailedAt;
    if (isAwaiting && hours(ageRef) < TRACKING_REMINDER_MIN_AGE_HOURS) continue;

    waiting.push({
      orderId: rec.orderId,
      orderNumber: rec.orderNumber || rec.orderId,
      ageDays: Math.floor(days(ageRef)),
      gaveUp,
    });
  }

  // Always advance the timer so we send at most once per interval, even when
  // there's nothing to report (we simply skip the message in that case).
  store.setMeta('lastTrackingReminderUnix', nowUnix);

  if (waiting.length === 0) {
    console.log('[track] daily tracking reminder: nothing awaiting a tracking number');
    return;
  }

  // Sort oldest first — those are the most urgent.
  waiting.sort((a, b) => b.ageDays - a.ageDays);

  const lines = waiting.map((w) => {
    const tag = w.gaveUp ? ' (gave up waiting — needs attention)' : '';
    const age = w.ageDays > 0 ? ` — ${w.ageDays}d waiting` : '';
    return `• Order ${w.orderNumber}${age}${tag}`;
  });

  const header = `📋 ${waiting.length} order${waiting.length === 1 ? '' : 's'} still need a Bosta tracking number on Ecwid:`;
  const footer = '\nAdd the tracking number on each Ecwid order so delivery status can be followed automatically.';
  await notifyMerchant(`${header}\n${lines.join('\n')}\n${footer}`);
  console.log(`[track] daily tracking reminder sent for ${waiting.length} order(s)`);
}

// Orders that got a Bosta tracking number on Ecwid but never entered the
// confirmed → tracking flow: the customer didn't answer the WhatsApp poll
// (status poll_sent) and was confirmed by phone, or the order isn't watched at
// all. Without this they were never marked Delivered (5 of 47 in Nov 2026).
// One Ecwid search per LOOK interval, not one call per order.
const ADOPT_FROM = new Set(['poll_sent', 'no_tracking', 'tracking_gone', ...AWAITING_TRACKING]);
const CLOSED = new Set([DELIVERED_STATUS, RETURNED_STATUS, CANCEL_FULFILLMENT_STATUS]);
export async function adoptShippedOrders({ now = Date.now(), search = searchOrders } = {}) {
  const last = store.getMeta('adoptShippedAt');
  if (last && now - new Date(last).getTime() < LOOK_EVERY_MS) return [];
  store.setMeta('adoptShippedAt', new Date(now).toISOString());
  const since = now - LOOK_MAX_DAYS * 86_400_000;
  // A staff note we wrote is not a shipment event — skip note-only updates.
  const orders = reallyUpdatedSince(await search(Math.floor(since / 1000), null, 'updated'), since);
  const recs = new Map(store.list().map((r) => [String(r.orderId), r]));
  const adopted = [];
  for (const o of orders) {
    const tn = extractTracking(o);
    if (!tn || CLOSED.has(o.fulfillmentStatus) || o.paymentStatus === CANCEL_STATUS) continue;
    const id = String(o.id);
    const rec = recs.get(id);
    if (rec && (rec.bostaTracking || !ADOPT_FROM.has(rec.status))) continue;
    const to = rec?.to || normalizePhone(o.billingPerson?.phone || o.shippingPerson?.phone || '', COUNTRY);
    store.upsert(id, { status: 'tracking', bostaTracking: tn, trackingFoundAt: new Date(now).toISOString(), to, orderNumber: rec?.orderNumber || o.orderNumber, adopted: true });
    adopted.push(o.orderNumber || id);
  }
  if (adopted.length) console.log(`[track] picked up ${adopted.length} shipped order(s) outside the confirm flow: ${adopted.join(', ')}`);
  return adopted;
}

export async function trackFromEcwid() {
  if (!bostaConfigured()) return;
  try { await adoptShippedOrders(); } catch (e) { console.warn('[track] adopt shipped orders failed:', e.message); }

  if (process.env.TRACK_DEBUG === 'true') {
    const summary = store.list().map(r => `${r.orderId}:${r.status}${r.bostaTracking ? '(' + r.bostaTracking + ')' : ''}`).join(' ');
    console.log(`[track][debug] store has ${store.list().length} orders: ${summary || '(none)'}`);
  }

  for (const rec of store.list()) {
    // --- Phase A: confirmed order, no tracking yet → look for one on the Ecwid order ---
    if (AWAITING_TRACKING.has(rec.status) && !rec.bostaTracking) {
      if (ms(rec.lastTrackLook) < LOOK_EVERY_MS) continue;
      store.upsert(rec.orderId, { lastTrackLook: new Date().toISOString() });

      if (days(rec.confirmedAt) > LOOK_MAX_DAYS) {
        store.upsert(rec.orderId, { status: 'no_tracking' }); // gave up waiting for a tracking number
        continue;
      }
      try {
        const order = await getOrder(rec.orderId);

        // Cancelled by hand in Ecwid (e.g. WILL_NOT_DELIVER) → stop waiting for
        // a tracking number that will never come, and keep it out of the digest.
        if (order.paymentStatus === CANCEL_STATUS || order.fulfillmentStatus === CANCEL_FULFILLMENT_STATUS) {
          store.upsert(rec.orderId, { status: 'cancelled' });
          console.log(`[track] order ${rec.orderId} is cancelled in Ecwid — stopped looking for tracking`);
          continue;
        }

        const tn = extractTracking(order);
        if (process.env.TRACK_DEBUG === 'true') {
          console.log(`[track][debug] ${rec.orderId}: extracted tracking="${tn}" | fulfillmentStatus="${order.fulfillmentStatus || ''}" | shipments=${JSON.stringify(order.shipments || [])}`);
        }
        if (tn) {
          store.upsert(rec.orderId, { status: 'tracking', bostaTracking: tn, trackingFoundAt: new Date().toISOString() });
          await notifyMerchant(`📦 Order ${rec.orderId}: tracking ${tn} picked up from Ecwid — now watching delivery status.`);
          console.log(`[track] order ${rec.orderId} tracking ${tn} found in Ecwid`);
        }
      } catch (err) {
        if (/not found|order_not_found|\b404\b/i.test(err.message)) {
          store.upsert(rec.orderId, { status: 'order_gone', shipError: err.message });
          console.warn(`[track] order ${rec.orderId} no longer exists in Ecwid — stopped looking`);
        } else {
          console.warn(`[track] look-up failed for ${rec.orderId}:`, err.message);
        }
      }
      continue;
    }

    // --- Phase B: tracked order → poll Bosta status ---
    if (rec.status === 'tracking' && rec.bostaTracking) {
      if (days(rec.trackingFoundAt) > STATUS_MAX_DAYS) {
        store.upsert(rec.orderId, { status: 'tracking_timeout' });
        continue;
      }
      if (ms(rec.lastStatusCheck) < STATUS_EVERY_MS) continue;
      store.upsert(rec.orderId, { lastStatusCheck: new Date().toISOString() });

      // The "not found / 400 / 404" give-up rule applies ONLY to the Bosta
      // lookup itself, so an unrelated error (e.g. from a message send or
      // notifyMerchant) can never mark the order 'tracking_gone'.
      let st;
      try {
        st = await getDeliveryState(rec.bostaTracking);
      } catch (err) {
        if (/not found|\b400\b|\b404\b/i.test(err.message)) {
          store.upsert(rec.orderId, { status: 'tracking_gone', shipError: err.message });
          console.warn(`[track] ${rec.orderId} not found in Bosta — stopped checking`);
        } else {
          console.warn(`[track] status check failed for ${rec.orderId}:`, err.message);
        }
        continue;
      }

      if (!st) {
        console.warn(`[track] order ${rec.orderId}: Bosta returned no state for ${rec.bostaTracking} — skipping this cycle`);
        continue;
      }

      try {
        // Remember what the state was BEFORE this check, so we can tell a brand
        // new postponement apart from "still postponed from last time we looked".
        const previousDetail = rec.lastStateDetail || '';
        const detail = st.detail || st.value || '';
        store.upsert(rec.orderId, { lastState: st.value, lastStateCode: st.code, lastStateDetail: detail });
        console.log(`[track] order ${rec.orderId} Bosta state: "${st.value}" (code ${st.code}) — detail: "${detail}"`);

        const customer = rec.repliedBy || rec.to;
        if (isDelivered(st.value)) {
          markAuto(rec.orderId, 'delivered');
          try { await updateOrder(rec.orderId, { fulfillmentStatus: DELIVERED_STATUS, paymentStatus: PAID_STATUS }); }
          catch (e) { console.warn(`[track] couldn't set Ecwid ${DELIVERED_STATUS} for ${rec.orderId}:`, e.message); }
          const offerSent = await trySend(customer, DELIVERED_TEMPLATE, LANG, rec.orderId);
          store.upsert(rec.orderId, { status: 'delivered' });
          let shoes = '';
          try { shoes = itemsText(await getOrder(rec.orderId)); } catch { /* alert without items */ }
          await notifyMerchant(`✅ أوردر ${rec.orderId} اتسلّم (بوسطة)${shoes ? `\n👟 ${shoes}` : ''}\nاتعلّم Delivered + Paid على Ecwid${offerSent ? ' واتبعت عرض الـ 100 جنيه.' : ' — بس عرض الـ 100 جنيه ما اتبعتش (شوف اللوج).'}`);
          console.log(`[track] order ${rec.orderId} delivered — Ecwid updated${offerSent ? ' + offer sent' : ', offer NOT sent'}`);
        } else if (isReturned(st.value)) {
          const askNow = REJECTED_TEMPLATE && customer && !rec.exceptionNotified;
          if (askNow) await trySend(customer, REJECTED_TEMPLATE, LANG, rec.orderId);
          await restockOrder(rec.orderId); // put the returned size(s) back into stock
          markAuto(rec.orderId, 'returned');
          try { await updateOrder(rec.orderId, { fulfillmentStatus: RETURNED_STATUS, paymentStatus: CANCEL_STATUS }); }
          catch (e) { console.warn(`[track] couldn't set Ecwid ${RETURNED_STATUS} for ${rec.orderId}:`, e.message); }
          store.upsert(rec.orderId, { status: 'returned', exceptionNotified: true });
          await notifyMerchant(`↩️ Order ${rec.orderId} RETURNED — restocked items and marked Returned + Cancelled on Ecwid${askNow ? ', asked the customer the reason' : ''}.`);
          console.log(`[track] order ${rec.orderId} returned — restocked + Ecwid updated${askNow ? ' + reason message sent' : ''}`);
        } else if (isCanceled(st.value)) {
          markAuto(rec.orderId, 'cancelled');
          try { await updateOrder(rec.orderId, { paymentStatus: CANCEL_STATUS, fulfillmentStatus: CANCEL_FULFILLMENT_STATUS }); }
          catch (e) { console.warn(`[track] couldn't set Ecwid cancelled for ${rec.orderId}:`, e.message); }
          store.upsert(rec.orderId, { status: 'shipment_canceled' });
          await notifyMerchant(`🚫 Order ${rec.orderId} shipment CANCELED in Bosta — marked Cancelled on Ecwid.`);
          console.log(`[track] order ${rec.orderId} shipment canceled — Ecwid updated`);
        } else if (isPostponed(detail)) {
          // Only message the customer on a FRESH postponement — not every poll
          // cycle while Bosta keeps reporting the same "postponed" state.
          // Best signal: the timestamp of the latest exception entry — a new
          // postponement always has a new one. Fall back to comparing the
          // previous detail text when Bosta didn't give a timestamp.
          const exKey = st.exceptionKey || '';
          const wasAlreadyPostponed = exKey
            ? rec.lastExceptionKey === exKey
            : isPostponed(previousDetail);
          // Extra guard against counting the same postponement twice.
          const recentlyCounted = rec.lastPostponedAt && ms(rec.lastPostponedAt) < POSTPONE_RECOUNT_GUARD_MS;

          if (!wasAlreadyPostponed && !recentlyCounted) {
            const postponedCount = (rec.postponedCount || 0) + 1;
            store.upsert(rec.orderId, {
              postponedCount,
              lastPostponedAt: new Date().toISOString(),
              lastExceptionKey: exKey,
              scheduledAt: st.scheduledAt || null,
            });

            const sent = await trySendPostponed(customer, rec.orderNumber, rec.orderId);
            await notifyMerchant(
              `⏳ Order ${rec.orderId} POSTPONED to another day (Bosta: "${detail}")${sent ? ' — notified the customer.' : POSTPONED_TEMPLATE ? ' — message send failed, see logs.' : ' — no POSTPONED_TEMPLATE_NAME set, customer NOT notified.'}`
            );
            console.log(`[track] order ${rec.orderId} postponed (#${postponedCount}) — ${sent ? 'customer notified' : 'customer NOT notified'}`);

            // Second (or later) postponement on the SAME order → ping the owner directly,
            // via an approved template so it isn't limited by the 24h session window.
            if (postponedCount >= 2 && MERCHANT_ALERT_NUMBER && OWNER_ALERT_TEMPLATE) {
              try {
                await sendTemplate(MERCHANT_ALERT_NUMBER, OWNER_ALERT_TEMPLATE, LANG, [
                  rec.orderNumber || rec.orderId,
                  detail,
                ]);
                console.log(`[track] order ${rec.orderId} postponed again (#${postponedCount}) — alerted owner on ${MERCHANT_ALERT_NUMBER}`);
              } catch (e) {
                console.warn(`[track] couldn't WhatsApp-alert owner about repeat postponement for ${rec.orderId}:`, e.message);
              }
            } else if (postponedCount >= 2 && !OWNER_ALERT_TEMPLATE) {
              console.warn(`[track] order ${rec.orderId} postponed again (#${postponedCount}) but OWNER_ALERT_TEMPLATE_NAME isn't set — owner NOT alerted`);
            }

            // A SECOND postponement is treated as "this isn't working out" —
            // auto-cancel the order in Ecwid (same fields the manual Cancel
            // button uses) and tell the customer. The order deliberately STAYS
            // in 'tracking' (flagged autoCancelled) so that if Bosta still
            // delivers or returns the shipment we notice it: delivered offer,
            // return restock, etc. still work.
            if (postponedCount >= 2 && !rec.autoCancelled) {
              markAuto(rec.orderId, 'cancelled');
          try { await updateOrder(rec.orderId, { paymentStatus: CANCEL_STATUS, fulfillmentStatus: CANCEL_FULFILLMENT_STATUS }); }
              catch (e) { console.warn(`[track] couldn't set Ecwid cancelled for ${rec.orderId} after repeat postponement:`, e.message); }

              const cancelSent = await trySend(customer, POSTPONED_CANCEL_TEMPLATE, LANG, rec.orderId);
              store.upsert(rec.orderId, { autoCancelled: true }); // NOT status:'cancelled' — keep tracking
              await notifyMerchant(
                `🚫 Order ${rec.orderId} auto-CANCELLED in Ecwid after a 2nd postponement (الشحنة لسه شغالة في Bosta — الغيها يدوياً لو عايز)${cancelSent ? ' — customer notified.' : POSTPONED_CANCEL_TEMPLATE ? ' — customer message failed, see logs.' : ' — no POSTPONED_CANCEL_TEMPLATE_NAME set, customer NOT notified.'}`
              );
              console.log(`[track] order ${rec.orderId} auto-cancelled in Ecwid after 2nd postponement (still tracking)`);
            }
          }
          // keep status 'tracking' — keep watching for the next attempt
        } else if (isCustomerRefused(detail)) {
          // Genuine refusal (not a postponement) — this is what REJECTED_TEMPLATE
          // is actually for: ask the customer the reason / offer a size fix.
          if (!rec.exceptionNotified) {
            await trySend(customer, REJECTED_TEMPLATE, LANG, rec.orderId);
            store.upsert(rec.orderId, { exceptionNotified: true }); // keep status 'tracking' — keep watching
            await notifyMerchant(`⚠️ Order ${rec.orderId} customer REFUSED the shipment (Bosta: "${detail}") — asked the reason / size fix. Still watching for delivered or returned.`);
            console.log(`[track] order ${rec.orderId} customer refused — reason message sent (still tracking)`);
          }
        } else if (needsAction(st.value)) {
          // An Exception whose detail text didn't match postponed or refused
          // (e.g. a bare "Exception" like QA9NA). Don't blindly send the
          // customer a "rejection reason" message — log the raw Bosta payload
          // once and alert the merchant, so the real reason can be identified.
          if (!rec.unknownExceptionLogged) {
            console.warn(`[track] ${rec.orderId} unrecognized exception raw:`, JSON.stringify({
              state: st.raw?.state,
              maskedState: st.raw?.maskedState,
              keys: Object.keys(st.raw || {}),
            }).slice(0, 800));
            store.upsert(rec.orderId, { unknownExceptionLogged: true });
            await notifyMerchant(`⚠️ Order ${rec.orderId} Exception غير معروف (Bosta: "${detail}", code ${st.code}) — راجعه يدوياً.`);
          }
        }
        // otherwise still in transit (or exception already handled) — keep checking next interval
      } catch (err) {
        // An error while HANDLING the state never changes the order's status.
        // The order stays 'tracking' and is retried on the next cycle.
        console.warn(`[track] handling failed for ${rec.orderId} (kept as 'tracking', will retry):`, err.message);
      }
      continue;
    }
  }

  // Daily digest of orders still missing a tracking number (self-throttled).
  await remindAwaitingTracking();
}
