// Polls Ecwid for newly placed orders (no webhook needed) and sends each one
// the WhatsApp Confirm/Cancel poll. Idempotency is handled by the store, so an
// order is never messaged twice. Failed sends are tracked and retried every
// cycle until they succeed or hit a safety cap.
//
// Each step of a cycle is isolated in its own try/catch, so a failure in one
// step (e.g. Ecwid search, auto-ship, a notify error) can never stop the
// delivery-status tracking step (trackFromEcwid) from running.

import { searchOrders, getOrder, extractOrderInfo } from './ecwid.js';
import { sendPollTemplate } from './whatsapp.js';
import { normalizePhone } from './phone.js';
import { store } from './store.js';
import { trackFromEcwid } from './ecwid_tracking.js';
import { checkAbandonedCarts, hasRecentCartConfirm } from './abandoned_carts.js';
import { autoShipOrder } from './auto_ship.js';
import { notifyMerchant } from './notify.js';
import { maybeRunSheetSync } from './sheet_sync.js';
import { maybeRunQpEcwidSync } from './qp_ecwid.js';
import { maybeRunEcwidManualMessages } from './ecwid_manual_msgs.js';
import { maybeRunBostaDeliveredMessages } from './bosta_delivered_msgs.js';
import { maybeRunShipNotes } from './ship_notes.js';
import { updateOrder } from './ecwid.js';
import { giftInsoles, withGiftNote } from './gift_offer.js';

const COUNTRY = process.env.DEFAULT_COUNTRY_CODE || '20';
const OVERLAP_SEC = 120;            // re-scan a little into the past when discovering new orders
const MAX_RETRY_HOURS = Number(process.env.MAX_RETRY_HOURS || 24); // stop retrying a stuck order after this
const AUTO_SHIP = String(process.env.AUTO_SHIP ?? 'true').toLowerCase() !== 'false';
const SHIP_DELAY_MIN = Number(process.env.SHIP_DELAY_MIN || 15); // grace window after confirm

const nowUnix = () => Math.floor(Date.now() / 1000);

// Orders of GIFT_MIN_TOTAL+ get the free-insoles line in their staff note, so
// whoever packs the shipment adds them. Never blocks the poll.
async function markGift(order, total) {
  try {
    const day = new Date(order.createDate || Date.now()).toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
    const n = giftInsoles(total ?? order.total, day);
    if (!n) return;
    const notes = withGiftNote(order.privateAdminNotes, n);
    if (notes == null) return;
    await updateOrder(order.id, { privateAdminNotes: notes });
    console.log(`[gift] order ${order.id} (${order.total}) → ${n} free insoles noted`);
  } catch (e) { console.warn(`[gift] couldn't note gift on ${order?.id}:`, e.message); }
}

// Try to send the poll for one order. Records the outcome in the store.
// Returns true on success. `isRetry` only affects logging.
async function attemptSend(orderId, prev = {}, isRetry = false) {
  try {
    const order = await getOrder(orderId);
    const { phone, orderNumber, total, products } = extractOrderInfo(order);

    const to = normalizePhone(phone, COUNTRY);
    if (!to) {
      console.warn(`[poll] order ${orderId} has no usable phone, skipping`);
      store.upsert(orderId, { status: 'no_phone', orderNumber });
      return false;
    }

    // Order created from an abandoned-cart offer the customer just confirmed:
    // don't send the standard poll (it lists the items WITHOUT the free gift,
    // and customers cancel). Register it for manual tracking instead.
    if (hasRecentCartConfirm(to)) {
      store.upsert(orderId, {
        status: 'confirmed_noship',
        to,
        orderNumber,
        confirmedAt: new Date().toISOString(),
        fromCart: true,
      });
      await markGift(order, total);
      console.log(`[poll] order ${orderId} comes from a cart confirmation — standard poll skipped`);
      return true;
    }

    await markGift(order, total);
    await sendPollTemplate(to, { products, total, orderId });
    store.upsert(orderId, { status: 'poll_sent', to, orderNumber });
    console.log(`[poll] ${isRetry ? 'retry succeeded' : 'poll sent'} for order ${orderId} to ${to}`);
    return true;
  } catch (err) {
    const attempts = (prev.attempts || 0) + 1;
    store.upsert(orderId, {
      status: 'send_failed',
      attempts,
      // keep the first-failure timestamp so the cap is measured from the start
      firstFailedAt: prev.firstFailedAt || new Date().toISOString(),
      lastError: err.message,
    });
    console.error(`[poll] send failed for order ${orderId} (attempt ${attempts}):`, err.message);
    return false;
  }
}

async function pollOnce() {
  let lastCheck = store.getMeta('lastCheckUnix');

  // First ever run: remember "now" and do NOT message pre-existing orders.
  if (!lastCheck) {
    store.setMeta('lastCheckUnix', nowUnix());
    console.log('[poll] initialized — will handle orders placed from now on');
    return;
  }

  // 1) Discover newly placed orders (narrow window so we never touch old orders).
  //    The discovery cursor only advances if the search succeeded.
  try {
    const createdFrom = lastCheck - OVERLAP_SEC;
    const orders = await searchOrders(createdFrom);

    for (const summary of orders) {
      const orderId = String(summary.id ?? summary.orderId ?? summary.orderNumber);
      if (!orderId || orderId === 'undefined') continue;
      if (store.has(orderId)) continue; // already seen (sent, failed, no_phone, etc.)
      await attemptSend(orderId, {}, false);
    }

    store.setMeta('lastCheckUnix', nowUnix());
  } catch (err) {
    console.error('[poll] discovery step failed:', err.message);
  }

  // 2) Retry every order still stuck in "send_failed", until it works or ages out.
  try {
    for (const rec of store.list()) {
      if (rec.status !== 'send_failed') continue;

      const startedAt = new Date(rec.firstFailedAt || rec.updatedAt || Date.now()).getTime();
      const ageHours = (Date.now() - startedAt) / 3_600_000;
      if (ageHours > MAX_RETRY_HOURS) {
        store.upsert(rec.orderId, { status: 'send_failed_giveup' });
        console.warn(`[poll] giving up on order ${rec.orderId} after ${MAX_RETRY_HOURS}h (${rec.attempts} attempts)`);
        continue;
      }
      await attemptSend(rec.orderId, rec, true);
    }
  } catch (err) {
    console.error('[poll] retry step failed:', err.message);
  }

  // 3) Auto-ship: confirmed orders past their grace window, shipped via Bosta
  //    automatically — unless something about the order makes that unsafe to do
  //    blind, in which case it's left exactly where the fully-manual flow leaves
  //    it (status 'ship_failed', which the bridge below already knows to treat
  //    as "waiting for someone to paste a tracking number").
  if (AUTO_SHIP) {
    try {
      for (const rec of store.list()) {
        if (rec.status !== 'confirmed') continue;
        const elapsedMin = (Date.now() - new Date(rec.confirmedAt || 0).getTime()) / 60_000;
        if (elapsedMin < SHIP_DELAY_MIN) continue; // still inside the cancellation window

        try {
          const { trackingNumber } = await autoShipOrder(rec.orderId);
          store.upsert(rec.orderId, {
            status: 'tracking',
            bostaTracking: trackingNumber,
            trackingFoundAt: new Date().toISOString(),
          });
          await notifyMerchant(`🚚 Order ${rec.orderId} auto-shipped via Bosta — tracking ${trackingNumber}.`);
          console.log(`[autoship] order ${rec.orderId} shipped, tracking ${trackingNumber}`);
        } catch (err) {
          store.upsert(rec.orderId, { status: 'ship_failed', shipError: err.message });
          console.warn(`[autoship] order ${rec.orderId} not shipped: ${err.message}`);
          try {
            await notifyMerchant(`⚠️ Order ${rec.orderId} auto-ship skipped (${err.message}) — needs a manual tracking number.`);
          } catch (e) {
            console.warn('[autoship] notifyMerchant failed:', e.message);
          }
        }
      }
    } catch (err) {
      console.error('[poll] autoship step failed:', err.message);
    }
  }

  // 4) Bridge: pick up Bosta tracking numbers (auto-ship above, or pasted in
  //    manually) and poll their delivery status to send Delivered/Postponed/
  //    Exception messages. Must run no matter what happened above.
  try {
    await trackFromEcwid();
  } catch (err) {
    console.error('[poll] trackFromEcwid failed:', err.message);
  }

  // 5) Abandoned-cart "last piece" nudges (self-throttled to its own interval).
  try {
    await checkAbandonedCarts();
  } catch (err) {
    console.error('[poll] abandoned carts step failed:', err.message);
  }

  // 6) QP delivered → Ecwid order Delivered + Paid (self-throttled, every 10 min).
  try {
    await maybeRunQpEcwidSync();
  } catch (err) {
    console.error('[poll] QP → Ecwid step failed:', err.message);
  }

  // 6b) Orders closed by hand on Ecwid → the same customer message (every 10 min).
  try {
    await maybeRunEcwidManualMessages();
  } catch (err) {
    console.error('[poll] Ecwid manual messages step failed:', err.message);
  }

  // 6c) Every Bosta delivery → the delivered message (also non-Ecwid shipments; every 30 min).
  try {
    await maybeRunBostaDeliveredMessages();
  } catch (err) {
    console.error('[poll] Bosta delivered messages step failed:', err.message);
  }

  // 6c2) Bosta delivered (incl. paid online) but Ecwid not Delivered + Paid → fix (every 2 h, tracking match only).
  try {
    const { maybeRunBostaPaidFix } = await import('./bosta_ecwid_check.js');
    await maybeRunBostaPaidFix();
  } catch (err) {
    console.error('[poll] Bosta paid fix step failed:', err.message);
  }

  // 6c3) Store categories ordered by best sellers of the last 90 days (once a day).
  try {
    const { maybeSortCategoriesByBestsellers } = await import('./ecwid.js');
    await maybeSortCategoriesByBestsellers();
  } catch (err) {
    console.error('[poll] best-seller sort step failed:', err.message);
  }

  // 6c4) 2-month "how are your shoes" WhatsApp check-in (feedback_msgs.js; off until its template is set).
  try {
    const { maybeRunFeedback } = await import('./feedback_msgs.js');
    await maybeRunFeedback();
  } catch (err) {
    console.error('[poll] feedback step failed:', err.message);
  }

  // 6d) Ecwid staff notes: who shipped the order (Bosta / QP / private courier; every 15 min).
  try {
    await maybeRunShipNotes();
  } catch (err) {
    console.error('[poll] ship notes step failed:', err.message);
  }

  // 7) Sales sheet: delivered Bosta/QP orders → Google Sheet (self-throttled, hourly).
  try {
    await maybeRunSheetSync();
  } catch (err) {
    console.error('[poll] sheet sync step failed:', err.message);
  }
}

export function startPolling(intervalSec) {
  const ms = Math.max(15, intervalSec) * 1000;
  const tick = () =>
    pollOnce().catch((err) => console.error('[poll] cycle error:', err.message));
  tick(); // run immediately on boot
  setInterval(tick, ms);
  console.log(`[poll] polling Ecwid every ${ms / 1000}s`);
}
