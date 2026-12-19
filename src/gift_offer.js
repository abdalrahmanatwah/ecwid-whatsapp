// "2 free medical insoles on any order of 4,000 EGP or more."
// One place for the offer's rules, used by the poller (staff note on new
// orders) and the sheet (insole cost counted on the delivered row).
// Env: GIFT_MIN_TOTAL (4000), GIFT_INSOLES (2), GIFT_FROM (YYYY-MM-DD, offer start),
// GIFT_OFF=true to switch it off.

export const GIFT_MIN_TOTAL = Number(process.env.GIFT_MIN_TOTAL || 4000);
export const GIFT_INSOLES = Number(process.env.GIFT_INSOLES || 2);
export const GIFT_FROM = process.env.GIFT_FROM || '2026-12-19';
// Rows go by delivery day: orders from the 19th arrive from the 20th on, and
// orders delivered on the 19th were placed before the offer.
export const GIFT_SHEET_FROM = process.env.GIFT_SHEET_FROM || '2026-12-20';
export const GIFT_OFF = String(process.env.GIFT_OFF || '').toLowerCase() === 'true';
const OFF = GIFT_OFF;

// How many gift insoles an order of `total` placed/delivered on `ymd` earns (0 = none).
export function giftInsoles(total, ymd, opts = {}) {
  const min = opts.min ?? GIFT_MIN_TOTAL;
  const from = opts.from ?? GIFT_FROM;
  if (opts.off ?? OFF) return 0;
  if (!(Number(total) >= min)) return 0;
  if (ymd && from && String(ymd).slice(0, 10) < from) return 0;
  return opts.count ?? GIFT_INSOLES;
}

export const GIFT_MARK = '🎁 هدية:';
export function giftNoteLine(count = GIFT_INSOLES) {
  return `${GIFT_MARK} ${count} فرش طبي مجاناً (عرض الأوردر فوق ${GIFT_MIN_TOTAL.toLocaleString('en-US')} ج) — ضيفهم في الشحنة`;
}

// Adds the gift line to an order's staff note once. Returns the new note, or null if already there.
export function withGiftNote(notes, count = GIFT_INSOLES) {
  const cur = String(notes || '');
  if (cur.includes(GIFT_MARK) && /فرش/.test(cur)) return null;
  const line = giftNoteLine(count);
  return cur ? `${cur}\n${line}` : line;
}
