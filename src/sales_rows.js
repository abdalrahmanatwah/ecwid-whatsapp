// Turns Bosta deliveries and QP orders into rows for the "499K Sales" sheet.
//
// Pure functions only (no network, no disk) so the rules can be tested against
// real carrier exports. sheet_sync.js does the I/O.
//
// Every order ends up in exactly one bucket:
//   sale   → a row in the month tab (delivered shoes with money collected)
//   review → a row in the review tab, for a human to decide (zero collection,
//            unclear description, non-shoe items, partial deliveries, exchanges)
//   return → counted in the month's refused/returned total, no row
//   skip   → ignored (still in transit, fee lines, return pickups)

import { POSTPONED_NOTE } from './phones.js';
import { giftInsoles, GIFT_MIN_TOTAL, GIFT_SHEET_FROM } from './gift_offer.js';

const CAIRO_TZ = 'Africa/Cairo';

export const BRANDS = ['ASICS', 'ADIDAS', 'NIKE', 'ON', 'OTHER'];

// Order matters: the first pattern that matches a segment wins.
const BRAND_PATTERNS = [
  ['ASICS', /\basics\b|\bascis\b|\basisc\b|اسيكس|أسيكس/i],
  ['ADIDAS', /\badidas\b|\badizero\b|\by-3\b|\bterrex\b|\bhyperboost\b|\bultraboost\b/i],
  ['NIKE', /\bnike|nikecourt|\bvomero\b|\bpegasus\b|\bvapor\b|نايك/i],
  ['ON', /\bon running\b|\bon cloud|\bcloud ?tilt\b|\bcloudrock\b|\bcloudmonster\b|\bcloudsurfer\b|\broger\b|\bon fire\b|^\s*on\s+(the\s+)?(roger|cloud|fire)/i],
  ['OTHER', /\breebok\b|\brebook\b|north face|\bbrooks\b|new balance|\btimberland\b|motion access|\bpuma\b|\bskechers\b|\bhoka\b|\bsaucony\b|\bmizuno\b|\bunder armour\b|\blacoste\b|\bcolumbia\b|\bhead\b|\bbabolat\b|\bwilson\b|\byonex\b|\bjoma\b|\bbullpadel\b/i],
];

const NON_SHOE = /tennis ba+g|\bbag\b|شنط|backpack|\bsocks?\b|شراب|مضرب|racket|t-?\s?shirts?|تيشيرت/i;
const INSOLE = /insole|فرش/i;

// Sizes are always 35+, so any count above this is a size, not an insole count.
const MAX_INSOLES = 4;

export function detectBrand(text) {
  for (const [brand, re] of BRAND_PATTERNS) if (re.test(text)) return brand;
  return null;
}

export function countInsoles(desc) {
  const text = String(desc || '');
  const patterns = [
    /(\d+)\s*[×x]?\s*comfort foam insoles?/gi,
    /comfort foam insoles?\s*(?:\/\s*فرش طبي)?\s*:?\s*(\d+)/gi,
    /فرش(?:\s*طبي)?\s*:\s*(\d+)/g,
    /(\d+)\s*فرش/g,
    /insoles?[^\d]{0,12}quantity\s*(\d+)/gi,
  ];
  let best = 0;
  for (const re of patterns) {
    for (const m of text.matchAll(re)) {
      const n = Number(m[1]);
      if (n >= 1 && n <= MAX_INSOLES && n > best) best = n;
    }
  }
  return best;
}

// Splits a description into its items. Carriers join items with "//", " + "
// or ", " — but a single "/" usually separates two sizes of the SAME shoe
// ("40½ / 40"), so that one is not a split point.
export function splitItems(desc) {
  return String(desc || '')
    .split(/\s*\/\/\s*|\s*&&\s*|\s+\+\s+|,\s+(?=[A-Za-z])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

// Returns the shoe items in a description, each with its brand.
export function shoeItems(desc) {
  const items = [];
  for (const seg of splitItems(desc)) {
    // "asics 43 / on cloud 43" → two different shoes inside one segment
    const parts = seg.split(/\s+\/\s+/).filter((p) => detectBrand(p));
    const pieces = parts.length > 1 ? parts : [seg];
    for (const p of pieces) {
      const brand = detectBrand(p);
      if (brand) items.push({ text: p, brand });
    }
  }
  return items;
}

// Model price table: [{ key: 'hyperboost ephr', price: 1450 }, ...].
// The longest key contained in the item text wins, so "edge xt" beats "edge".
export function lookupModelPrice(itemText, priceTable) {
  const t = String(itemText || '').toLowerCase();
  let hit = null;
  for (const row of priceTable || []) {
    const k = String(row.key || '').toLowerCase().trim();
    if (!k || !(row.price > 0)) continue;
    if (t.includes(k) && (!hit || k.length > hit.key.length)) hit = { key: k, price: row.price };
  }
  return hit;
}

// ---- Dates -----------------------------------------------------------------

export function cairoDate(value) {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return String(value);
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: CAIRO_TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(d);
}

export const monthKey = (ymd) => (ymd ? ymd.slice(0, 7) : null);

// Google Sheets date serial (days since 1899-12-30).
export function sheetSerial(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86_400_000);
}

// ---- Normalizers -------------------------------------------------------------
// Bosta's API field names aren't fully documented, so read defensively: the
// same function handles the v1 single-delivery read, the list endpoints, and
// rows converted from the Excel export (used in tests).

const BOSTA_TYPE_CODES = { 10: 'SEND', 15: 'CASH_COLLECTION', 20: 'RTO', 25: 'CUSTOMER_RETURN_PICKUP', 30: 'EXCHANGE' };

function bostaTypeName(t) {
  if (t == null) return '';
  if (typeof t === 'object') return bostaTypeName(t.value ?? t.code ?? t.name);
  if (typeof t === 'number' || /^\d+$/.test(String(t))) return BOSTA_TYPE_CODES[Number(t)] || String(t);
  return String(t)
    .toUpperCase()
    .replace(/[\s-]+/g, '_')
    .replace(/^DELIVER$|^FORWARD$/, 'SEND')
    .replace(/^RETURN_TO_ORIGIN$|^RETURNED_TO_ORIGIN$/, 'RTO');
}

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export function bostaFee(d) {
  const direct = num(d?.shipmentFees);
  if (direct != null && direct > 0) return direct;
  const cycle = d?.wallet?.cashCycle;
  const fromCycle = num(cycle?.shipping_fees);
  if (fromCycle != null && fromCycle > 0) return fromCycle;
  return null;
}

export function bostaCustomerPaid(d) {
  const flex = d?.flexShippingInfo;
  if (flex?.isAmountCollected) return num(flex.amountToBeCollected) || 0;
  const cycleFlex = num(d?.wallet?.cashCycle?.flex_ship_amount);
  return cycleFlex && cycleFlex > 0 ? cycleFlex : 0;
}

export function normalizeBosta(d) {
  const state = d.state || {};
  const stateValue = String(state.value || state.state || d.maskedState || d.deliveryState || '');
  const type = bostaTypeName(d.type);
  const oldType = bostaTypeName(d.oldType ?? d.type?.before ?? d.previousType);
  // Bosta: state.deliveryTime is when it was delivered; state.delivering.time
  // is when it went out for delivery (fallback only). The timeline's
  // "Delivered" step is the last resort.
  const timelineDelivered = Array.isArray(d.timeline)
    ? d.timeline.find((t) => /delivered/i.test(t?.value || '') && t?.done)?.date
    : null;
  const deliveredAt =
    d.deliveredAt || (typeof state.deliveryTime === 'string' ? state.deliveryTime : null) || timelineDelivered ||
    state.deliveredAt || state.delivered?.time || state.delivering?.time ||
    d.collectedFromConsignee || (/delivered/i.test(stateValue) ? d.updatedAt : null);
  const description =
    d.specs?.packageDetails?.description || d.packageDetails?.description || d.description || '';
  return {
    id: `bosta:${d.trackingNumber}`,
    carrier: 'bosta',
    tracking: String(d.trackingNumber),
    type,
    oldType,
    state: stateValue,
    amount: Number(d.cod ?? d.codAmount ?? 0) || 0,
    // Bosta's fee is only on the single-delivery read (shipmentFees, or the
    // cash-cycle breakdown once settled); the list endpoint leaves it out, so
    // it's often null here and sheet_sync fills it in with a single read.
    fee: bostaFee(d),
    // "Flex ship": what a customer who refused paid toward the shipping.
    customerPaid: bostaCustomerPaid(d),
    description: String(description).replace(/\s+/g, ' ').trim(),
    note: String(d.notes || ''),
    phone: String(d.receiver?.phone || d.receiver?.secondPhone || d.receiverPhone || ''),
    createdDate: cairoDate(d.createdAt),
    deliveredDate: cairoDate(deliveredAt),
  };
}

// QP marks an order Delivered before it fills the "collected" date (that comes
// when QP settles the cash). Until then, use the moment our scraper saw the
// status change to Delivered — but only when it really changed while we were
// watching (status_changed_at after first_seen_at). Orders first imported
// already Delivered with no date stay undated, so old orders never land on the
// day of an import.
function qpSeenDeliveredAt(o) {
  if (!o.status_changed_at || !o.first_seen_at) return null;
  if (new Date(o.status_changed_at).getTime() <= new Date(o.first_seen_at).getTime()) return null;
  return cairoDate(o.status_changed_at);
}

export function normalizeQp(o) {
  return {
    id: `qp:${o.serial}`,
    carrier: 'qp',
    tracking: String(o.serial),
    type: 'SEND',
    oldType: '',
    state: String(o.status || ''),
    amount: Number(o.total_amount ?? 0) || 0,
    // QP charges you only what the customer didn't pay: a refusal where the
    // customer paid the shipping shows total_fees 0.
    fee: Number(o.total_fees ?? 0) || 0,
    customerPaid: 0,
    description: String(o.shipment_contents || '').replace(/\s+/g, ' ').trim(),
    note: String(o.status_note || '').replace(/\s+/g, ' ').trim(),
    createdDate: cairoDate(o.order_date),
    deliveredDate: o.status === 'Delivered' ? cairoDate(o.collected) || qpSeenDeliveredAt(o) : null,
    returnedDate: cairoDate(o.returned),
  };
}

// ---- Classification ------------------------------------------------------------

const MIN_PAIR_PRICE = 1700;
const ONE_PAIR_MAX = 4500; // up to this, two pairs listed with one paid = one pair kept

// Short carrier descriptions like "on fire 44" are ON The Roger Pro; spell the
// model out so the sheet's supplier section (which counts "roger") sees it.
function withModelName(text) {
  return /\bon fire\b/i.test(text) && !/roger/i.test(text) ? `ON The Roger Pro (${text})` : text;
}

// Drops the insole add-on text that carriers append after the size.
function cleanItemName(text) {
  return text.replace(/\s*[\/,]?\s*(\d+\s*)?(comfort foam insoles?|فرش).*$/i, '').trim() || text;
} // below this per pair, not every listed pair was paid for

// Supplier deals for offer days: a pair of this brand sold at or under
// maxPrice, delivered between from and to, costs `price` instead of the usual
// wholesale. Override with SHEET_OFFER_COSTS (JSON list).
// 27/11/2026 Black Friday: ASICS at 2,000 for the pairs sold at the offer price.
const OFFER_COSTS = (() => {
  try { return JSON.parse(process.env.SHEET_OFFER_COSTS || ''); } catch { /* default below */ }
  return [{ brand: 'ASICS', models: ['court ff', 'resolution'], maxPrice: 3000, price: 2000, from: '2026-11-27', to: '2026-12-15' }];
})();
export function offerRule(brand, perPairPrice, date, text = '', rules = OFFER_COSTS) {
  if (!date) return null;
  const t = String(text).toLowerCase();
  return rules.find((r) => r.brand === brand && perPairPrice > 0 && perPairPrice <= r.maxPrice && date >= r.from && date <= r.to
    && (!r.models || r.models.some((m) => t.includes(m)))) || null;
}

function reviewOrSale(n, priceTable) {
  const date = n.deliveredDate;
  const base = { id: n.id, carrier: n.carrier, date, amount: n.amount, fee: n.fee, description: n.description };

  if (n.amount <= 0) return { action: 'review', reason: 'تحصيل صفر (تحويل أو استبدال؟)', ...base };
  if (n.carrier === 'qp' && /استبدال/.test(n.note)) return { action: 'review', reason: `استبدال — ${n.note}`, ...base };

  const shoes = shoeItems(n.description);
  if (!shoes.length) {
    const what = NON_SHOE.test(n.description) ? 'مش شوز (شنطة أو غيره)' : INSOLE.test(n.description) ? 'فرش بس' : 'الوصف مش واضح';
    return { action: 'review', reason: what, ...base };
  }

  // Two (or more) pairs sent — often two sizes to try — but about one pair's
  // price collected: the customer kept one. Counted as one pair sold (the
  // first listed), as done by hand in October. Too little for even one pair
  // → review.
  let partial = false;
  if (shoes.length > 1 && n.amount <= ONE_PAIR_MAX) {
    if (n.amount < MIN_PAIR_PRICE) {
      return { action: 'review', reason: `الوصف فيه ${shoes.length} زوج والمحصّل ${n.amount}${n.note ? ' — ' + n.note : ''} (استلام جزئي؟)`, ...base };
    }
    shoes.splice(1);
    partial = true;
  }

  const paidInsoles = countInsoles(n.description);
  // Free insoles for big orders (gift_offer.js): their cost goes on the row, no revenue.
  const gift = giftInsoles(n.amount, date, { from: GIFT_SHEET_FROM });
  const insoles = Math.max(paidInsoles, gift);
  const pairs = Object.fromEntries(BRANDS.map((b) => [b, 0]));
  const costs = [];
  const newModels = [];
  // Price each pair would have sold at (insoles taken out), for offer rules.
  const insoleRevenue = paidInsoles >= 2 ? 600 : paidInsoles === 1 ? 350 : 0;
  const perPair = (n.amount - insoleRevenue) / shoes.length;
  let offerCost = false;
  for (const s of shoes) {
    pairs[s.brand]++;
    const hit = lookupModelPrice(withModelName(s.text), priceTable);
    const offer = offerRule(s.brand, perPair, date, s.text);
    if (offer) { costs.push({ price: offer.price }); offerCost = true; continue; }
    costs.push(hit ? { price: hit.price } : { brand: s.brand });
    if (!hit) newModels.push(s.text);
  }
  const brandsUsed = [...new Set(shoes.map((s) => s.brand))];
  const notes = [];
  if (n.carrier === 'bosta' && !(n.fee > 0)) notes.push('شحن تقديري');
  if (newModels.length) notes.push('الجملة من الافتراضات (موديل جديد)');
  if (partial) notes.push('اتبعت أكتر من زوج والمحصّل زوج واحد — محسوب زوج');
  if (offerCost) notes.push('جملة العرض (اتفاق المورد)');
  if (gift > paidInsoles) notes.push(`هدية ${gift} فرش (أوردر فوق ${GIFT_MIN_TOTAL.toLocaleString('en-US')})`);

  return {
    action: 'sale',
    ...base,
    name: shoes.map((s) => withModelName(cleanItemName(s.text))).join(' + '),
    brand: brandsUsed.join(' + '),
    insoles,
    pairs,
    costs,
    note: notes.join(' · '),
  };
}

// An Ecwid order delivered by a private courier (no carrier record): the
// order's items become the description, its total the amount collected.
// `fee` is what the courier charged (0 if not given).
// An Ecwid order's items as one description line (shoes + sizes, insoles count).
export function ecwidDescription(order) {
  const items = Array.isArray(order.items) ? order.items : [];
  const parts = [];
  let insoles = 0;
  for (const it of items) {
    const qty = Number(it.quantity) || 1;
    const opts = (it.selectedOptions || []).map((o) => o.value).filter(Boolean).join(' ');
    if (INSOLE.test(it.name || '') && !shoeItems(it.name || '').length) { insoles += qty; continue; }
    for (let i = 0; i < qty; i++) parts.push(`${it.name}${opts ? ' Size: ' + opts : ''}`);
  }
  return parts.join(' + ') + (insoles ? ` // ${insoles} Comfort Foam Insoles` : '');
}

export function privateSale(order, priceTable, date, fee = 0) {
  const description = ecwidDescription(order);
  const n = {
    id: `ecwid:${order.orderNumber || order.vendorOrderNumber || order.id}`,
    carrier: 'private', description, amount: Number(order.total) || 0, fee: Number(fee) || 0, note: '', deliveredDate: date,
  };
  const c = reviewOrSale(n, priceTable);
  if (c.action === 'sale') c.note = ['مندوب خاص · Ecwid #' + (order.orderNumber || order.id), c.note].filter(Boolean).join(' · ');
  return c;
}

export function classify(n, priceTable) {
  if (n.carrier === 'qp') {
    if (/^\s*(رسوم|استرجاع)/.test(n.description)) return { action: 'skip' };
    const postponed = !n.returnedDate && POSTPONED_NOTE.test(n.note);
    const neverLeft = /مجاش من الشركة/.test(n.note);
    if (n.state === 'Delivered' && n.deliveredDate) {
      if (n.amount <= 0 && n.returnedDate) return { action: 'return', id: n.id, carrier: n.carrier, date: n.createdDate, fee: n.fee, customerPaid: n.customerPaid || 0 };
      return reviewOrSale(n, priceTable);
    }
    if (n.state === 'Undelivered' && !neverLeft && !postponed) { // Undelivered = cancelled/refused
      return { action: 'return', id: n.id, carrier: n.carrier, date: n.createdDate, fee: n.fee, customerPaid: n.customerPaid || 0 };
    }
    return { action: 'skip' };
  }

  // Bosta
  const delivered = /delivered/i.test(n.state) && !/exchanged/i.test(n.state);
  if (n.type === 'RTO' && (!n.oldType || n.oldType === 'SEND')) {
    return { action: 'return', id: n.id, carrier: n.carrier, date: n.createdDate, fee: n.fee, customerPaid: n.customerPaid || 0 };
  }
  if (n.type === 'SEND' && /returned|return to|cancel/i.test(n.state)) {
    return { action: 'return', id: n.id, carrier: n.carrier, date: n.createdDate, fee: n.fee, customerPaid: n.customerPaid || 0 };
  }
  if (n.type === 'SEND' && delivered && n.deliveredDate) return reviewOrSale(n, priceTable);
  if (/EXCHANGE|CASH_COLLECTION/.test(n.type) && n.amount > 0 && /delivered|exchanged|collected/i.test(n.state)) {
    return {
      action: 'review', reason: 'استبدال / تحصيل', id: n.id, carrier: n.carrier, date: n.deliveredDate || n.createdDate,
      amount: n.amount, fee: n.fee, description: n.description,
    };
  }
  return { action: 'skip' };
}

// ---- Sheet rows ------------------------------------------------------------------

const A = "'الافتراضات'";
// Brand default wholesale cells in the assumptions tab.
export const BRAND_COST_CELL = {
  ASICS: `${A}!$B$3`, ADIDAS: `${A}!$B$4`, NIKE: `${A}!$B$5`, ON: `${A}!$B$6`, OTHER: `${A}!$B$7`,
};
const INSOLE_COST_CELL = `${A}!$B$8`;
const BOSTA_SHIPPING_CELL = `${A}!$B$9`;

// Columns A..Q of the month tab, for sheet row number r.
export function saleRowValues(sale, r) {
  const carrierLabel = sale.carrier === 'bosta' ? 'بوسطة' : sale.carrier === 'private' ? 'مندوب خاص' : 'QP';
  const cost = sale.costs.map((c) => (c.price ? String(c.price) : BRAND_COST_CELL[c.brand])).join('+');
  return [
    sheetSerial(sale.date),
    carrierLabel,
    sale.name,
    sale.brand,
    sale.insoles,
    sale.amount,
    sale.carrier === 'bosta' && !(sale.fee > 0) ? `=${BOSTA_SHIPPING_CELL}` : sale.fee,
    `=F${r}-G${r}`,
    `=${cost}+E${r}*${INSOLE_COST_CELL}`,
    `=H${r}-I${r}`,
    sale.note,
    ...BRANDS.map((b) => sale.pairs[b]),
    sale.id,
  ];
}

// Columns of the review tab.
export function reviewRowValues(item) {
  return [
    item.date ? sheetSerial(item.date) : '',
    item.carrier === 'bosta' ? 'بوسطة' : 'QP',
    item.description,
    item.amount,
    item.fee ?? '',
    item.reason,
    item.id,
    '',
  ];
}

// What a return actually cost you in shipping: the carrier's fee minus what
// the customer paid toward it. null when the fee isn't known yet.
export function returnCost(r) {
  if (!(r.fee > 0) && r.carrier === 'bosta') return null;
  return Math.max(0, (Number(r.fee) || 0) - (Number(r.customerPaid) || 0));
}
