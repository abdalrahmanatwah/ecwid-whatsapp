// Ecwid orders marked Delivered by hand → "مندوب خاص" sales rows, in the hourly
// sheet sync. An order counts here when:
//   - its fulfillment status is DELIVERED, changed on or after PRIVATE_AUTO_START;
//   - the automation didn't set it (Bosta / QP delivered, cancellations…) —
//     those are added from the carriers.
// Courier cost per order: PRIVATE_COURIER_FEE (default 250). A row already in the
// sheet (same ecwid:<number>) is never added twice.


export const PRIVATE_AUTO_START = process.env.PRIVATE_AUTO_START || '2026-11-14';
export const PRIVATE_COURIER_FEE = Number(process.env.PRIVATE_COURIER_FEE ?? 250);
const DELIVERED = process.env.DELIVERED_FULFILLMENT_STATUS || 'DELIVERED';
const LOOKBACK_DAYS = 14;

// Cairo calendar day (YYYY-MM-DD) of an Ecwid date ("2026-11-14 13:05:00 +0000") or unix seconds.
export function cairoDay(v) {
  const t = typeof v === 'number' ? v * 1000 : Date.parse(String(v || '').replace(' ', 'T').replace(' +0000', 'Z'));
  if (Number.isNaN(t)) return null;
  return new Date(t + 2 * 3600e3).toISOString().slice(0, 10);
}

// Pure filter, so it can be tested: which orders are hand-marked private deliveries.
export function pickManualPrivate(orders, { start = PRIVATE_AUTO_START, auto = () => false, effectiveUpdate = (o) => (o.updateTimestamp ? o.updateTimestamp * 1000 : Date.parse(String(o.updateDate || '').replace(' ', 'T').replace(' +0000', 'Z')) || 0) } = {}) {
  const picked = [];
  const skipped = [];
  for (const o of orders) {
    if (String(o.fulfillmentStatus) !== DELIVERED) continue;
    // Delivery day = the order's real last change (a staff note we wrote doesn't count).
    const eff = effectiveUpdate(o);
    const day = eff ? cairoDay(Math.floor(eff / 1000)) : null;
    if (!day || day < start) continue;
    const id = String(o.id ?? o.orderNumber);
    if (auto(id) || auto(String(o.orderNumber))) continue; // closed by Bosta / QP automation
    picked.push({ order: o, day });
  }
  return { picked, skipped };
}

export async function manualPrivateSales(priceTable) {
  const [{ searchOrders }, { isAuto }, { privateSale }, { effectiveUpdateMs }] = await Promise.all([
    import('./ecwid.js'), import('./auto_marks.js'), import('./sales_rows.js'), import('./note_touches.js'),
  ]);
  const fromDay = Date.parse(PRIVATE_AUTO_START + 'T00:00:00+02:00');
  const from = Math.floor(Math.max(fromDay, Date.now() - LOOKBACK_DAYS * 864e5) / 1000);
  const orders = await searchOrders(from, null, 'updated');
  const { picked, skipped } = pickManualPrivate(orders, { auto: isAuto, effectiveUpdate: (o) => effectiveUpdateMs(o) });
  const sales = picked.map(({ order, day }) => privateSale(order, priceTable, day, PRIVATE_COURIER_FEE));
  return { sales, skipped };
}

// ---- Private-courier returns ----------------------------------------------------
// An Ecwid order set to RETURNED by hand (not by the Bosta / QP automation, and
// with no Bosta / QP shipment in its staff note) counts as a refused private-
// courier shipment: it's added to the month's returns with PRIVATE_RETURN_FEE
// (default 200) as its shipping cost, and the packaging follows the returns count.
// Only returns from PRIVATE_RETURN_START on (default 2026-12-27) are counted.
export const PRIVATE_RETURN_FEE = Number(process.env.PRIVATE_RETURN_FEE ?? 200);
export const PRIVATE_RETURN_START = process.env.PRIVATE_RETURN_START || '2026-12-27';
const RETURNED = process.env.RETURNED_FULFILLMENT_STATUS || 'RETURNED';
const CARRIER_NOTE = /بوسطة|bosta|\bQP\b|كيو ?بي/i;

export function pickPrivateReturns(orders, { start = PRIVATE_RETURN_START, auto = () => false, effectiveUpdate } = {}) {
  const eff = effectiveUpdate || ((o) => (o.updateTimestamp ? o.updateTimestamp * 1000 : Date.parse(String(o.updateDate || '').replace(' ', 'T').replace(' +0000', 'Z')) || 0));
  const out = [];
  for (const o of orders) {
    if (String(o.fulfillmentStatus) !== RETURNED) continue;
    const t = eff(o);
    const day = t ? cairoDay(Math.floor(t / 1000)) : null;
    if (!day || day < start) continue;
    const id = String(o.id ?? o.orderNumber);
    if (auto(id) || auto(String(o.orderNumber))) continue; // returned by the Bosta / QP automation
    if (CARRIER_NOTE.test(String(o.privateAdminNotes || ''))) continue; // shipped with a carrier: counted from the carrier
    out.push({
      action: 'return', id: `ecwid:${o.orderNumber || o.id}`, carrier: 'private', date: day,
      fee: PRIVATE_RETURN_FEE, customerPaid: 0,
    });
  }
  return out;
}

export async function manualPrivateReturns() {
  const [{ searchOrders }, { isAuto }, { effectiveUpdateMs }] = await Promise.all([
    import('./ecwid.js'), import('./auto_marks.js'), import('./note_touches.js'),
  ]);
  const fromDay = Date.parse(PRIVATE_RETURN_START + 'T00:00:00+02:00');
  const from = Math.floor(Math.max(fromDay, Date.now() - LOOKBACK_DAYS * 864e5) / 1000);
  const orders = await searchOrders(from, null, 'updated');
  return pickPrivateReturns(orders, { auto: isAuto, effectiveUpdate: (o) => effectiveUpdateMs(o) });
}
