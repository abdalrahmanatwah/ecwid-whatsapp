// Hourly sync: delivered Bosta + QP orders → the "499K Sales" Google Sheet.
//
// What it does each run:
//   1. Collects orders: every QP order the scraper has stored, plus recent Bosta
//      deliveries (full listing when Bosta allows it, otherwise only the ones
//      this service tracks through Ecwid tracking numbers).
//   2. Sorts each into sale / review / return / skip (rules in sales_rows.js).
//   3. Sales → new rows above the "الإجمالي" row of that month's tab, with live
//      formulas. Next month's tab is created from the current one when needed.
//   4. Anything a human should decide → the "مراجعة" (review) tab.
//   5. Refused/returned counts per month → the "المرتجعات" tab, which the
//      month tab's summary reads.
//
// Never adds the same shipment twice: every row carries its shipment id in
// column Q, and ids already handled are also remembered on disk, so a row you
// delete on purpose (e.g. after reviewing it) is not re-added.

import { todayTotalsFrom, todayTotalsText } from './today_totals.js';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { Router } from 'express';
import * as sheets from './google_sheets.js';
import { profitByDay, salaryRow, planUpserts, ordersByDay, dailyRow, planDaily, DAILY_HEADERS } from './money_daily.js';
import { listRecentDeliveries, probeListing, deliveryShape } from './bosta_list.js';
import { getDeliveryState, bostaConfigured } from './bosta.js';
import { allQpOrders } from './qp_orders.js';
import { store } from './store.js';
import { notifyMerchant } from './notify.js';
import { metaAdsConfigured, monthSpend, dailySpend } from './meta_ads.js';
import { getOrder } from './ecwid.js';
import { manualPrivateSales } from './private_delivered.js';
import {
  normalizeBosta, normalizeQp, classify, privateSale, saleRowValues, reviewRowValues, monthKey, bostaFee, bostaCustomerPaid, returnCost,
} from './sales_rows.js';
import { ecwidDescription } from './sales_rows.js';
import { PURCHASES_TAB, FIRST_ROW as P_FIRST, parseDate, serialToDate, allocate, rowFormulas, speed, SPEED_HEADERS, cashCycles, adjustUnits, staleStock, staleMessage, CYCLES_TAB, CYCLE_MONTHS, CYCLE_HEADERS } from './purchases.js';

const SHEET_ID = process.env.SALES_SHEET_ID || '';
const ENABLED = String(process.env.SHEET_SYNC ?? 'true').toLowerCase() !== 'false';
const DRY_RUN = String(process.env.SHEET_SYNC_DRY_RUN || '').toLowerCase() === 'true';
const EVERY_MS = Number(process.env.SHEET_SYNC_INTERVAL_MINUTES || 60) * 60_000;
// Orders resolved before this day were entered by hand and are never touched.
const START = process.env.SHEET_SYNC_START || '2026-10-22';
const STATE_FILE = process.env.SHEET_SYNC_FILE || '/var/data/sheet_sync.json';
const BOSTA_LOOKBACK_DAYS = Number(process.env.SHEET_SYNC_BOSTA_DAYS || 45);

const ASSUMPTIONS = 'الافتراضات';
const REVIEW_TAB = 'مراجعة';
const RETURNS_TAB = 'المرتجعات';
const TOTAL_LABEL = 'الإجمالي';
const FIRST_DATA_ROW = 5;

const MONTHS_AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
// Tabs created by hand before the sync existed.
const LEGACY_TABS = { '2026-10': 'أكتوبر' };

const q = (tab) => `'${tab.replace(/'/g, "''")}'`;

// ---- local state ----------------------------------------------------------------

function loadState() {
  try {
    if (existsSync(STATE_FILE)) return JSON.parse(readFileSync(STATE_FILE, 'utf8'));
  } catch (e) {
    console.warn('[sheet] state file unreadable, starting fresh:', e.message);
  }
  return { processed: {}, lastRunAt: null, lastResult: null };
}

function saveState(state) {
  mkdirSync(dirname(STATE_FILE), { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

// ---- gathering orders -------------------------------------------------------------

// Bosta deliveries we know about only through Ecwid tracking numbers. Used when
// Bosta's listing endpoint is unavailable. Incomplete: orders that never went
// through Ecwid are missing, so return counts are not written from this.
async function bostaFromEcwid(processed) {
  const out = [];
  for (const rec of store.list()) {
    if (!rec.bostaTracking || processed[`bosta:${rec.bostaTracking}`]) continue;
    if (!['delivered', 'returned', 'shipment_canceled'].includes(rec.status)) continue;
    try {
      const st = await getDeliveryState(rec.bostaTracking);
      if (st?.raw) out.push(st.raw);
    } catch (e) {
      console.warn(`[sheet] Bosta read failed for ${rec.bostaTracking}:`, e.message);
    }
  }
  return out;
}

// QP data is only trusted for return counts when the scraper has synced
// recently; a stopped scraper would otherwise drive the counts to zero.
const QP_FRESH_HOURS = Number(process.env.SHEET_SYNC_QP_FRESH_HOURS || 3);

// Bosta writes "collected 0" when the customer paid online (InstaPay / wallet
// / card). For a delivered Bosta shipment with 0 collected, take the price and
// items from the Ecwid order that carries the same tracking number, so it goes
// straight in as a sale instead of waiting in review.
async function fillOnlinePaid(orders, state) {
  const zero = orders.filter((n) => n.carrier === 'bosta' && n.amount <= 0 && n.type === 'SEND' && /delivered/i.test(n.state || '') && !state.processed[n.id]);
  if (!zero.length || !process.env.ECWID_STORE_ID) return;
  let ecwid = [];
  try {
    const { searchOrders } = await import('./ecwid.js');
    ecwid = await searchOrders(Math.floor((Date.now() - 60 * 86_400_000) / 1000), null, 'created');
  } catch (e) { console.warn('[sheet] Ecwid lookup for online-paid Bosta orders failed:', e.message); return; }
  const byTracking = new Map();
  for (const o of ecwid) {
    const ts = [o.trackingNumber, ...(o.shipments || []).map((sh) => sh?.trackingNumber || sh?.tracking_number)].map((t) => String(t || '').trim()).filter(Boolean);
    for (const t of ts) byTracking.set(t, o);
  }
  // Fallbacks when the Ecwid order has no tracking field: the tracking number in
  // the staff note ("اتشحن مع: بوسطة · 123…"), then the receiver's phone (the
  // newest open order placed up to 14 days before the shipment, never after it).
  const { ecwidPhones, phoneKeys } = await import('./phones.js');
  const byNote = new Map();
  const byPhone = new Map();
  for (const o of ecwid) {
    for (const m of String(o.privateAdminNotes || '').matchAll(/\d{7,12}/g)) byNote.set(m[0], o);
    for (const k of ecwidPhones(o)) (byPhone.get(k) || byPhone.set(k, []).get(k)).push(o);
  }
  const placed = (o) => (o.createTimestamp ? o.createTimestamp * 1000 : Date.parse(String(o.createDate || '').replace(' ', 'T').replace(' +0000', 'Z')) || 0);
  const byPhoneFor = (n) => {
    const shipped = Date.parse(`${n.createdDate || ''}T12:00:00+02:00`);
    if (Number.isNaN(shipped)) return null;
    const keys = [...phoneKeys(n.phone || '')];
    const c = keys.flatMap((k) => byPhone.get(k) || [])
      .filter((o) => placed(o) <= shipped + 86_400_000 && placed(o) >= shipped - 14 * 86_400_000)
      .filter((o) => !/CANCELLED/.test(o.paymentStatus || '') && !['RETURNED', 'WILL_NOT_DELIVER'].includes(o.fulfillmentStatus))
      .sort((a, b) => placed(b) - placed(a));
    return c[0] || null;
  };
  for (const n of zero) {
    const o = byTracking.get(String(n.tracking)) || byNote.get(String(n.tracking)) || byPhoneFor(n);
    if (!o || !(Number(o.total) > 0)) continue;
    n.amount = Number(o.total);
    const desc = ecwidDescription(o);
    if (desc) n.description = desc;
    n.paidOnline = o.orderNumber || o.id;
  }
}

async function gatherOrders(state) {
  const qpRaw = allQpOrders();
  const qpLastSeen = qpRaw.reduce((m, o) => (o.last_seen_at && o.last_seen_at > m ? o.last_seen_at : m), '');
  const qpFresh = Boolean(qpLastSeen) && Date.now() - new Date(qpLastSeen).getTime() < QP_FRESH_HOURS * 3_600_000;
  const orders = qpRaw.map(normalizeQp);
  let bostaSource = 'none';
  let bostaComplete = false;
  if (bostaConfigured()) {
    let raws;
    try {
      const r = await listRecentDeliveries({ sinceDays: BOSTA_LOOKBACK_DAYS });
      raws = r.deliveries;
      bostaSource = r.strategy + (r.paging != null ? `#${r.paging}` : '');
      bostaComplete = r.complete;
      if (!r.complete) {
        // Only the newest page was readable: add the Ecwid-tracked deliveries
        // too, so older shipments delivered today aren't missed.
        const seen = new Set(raws.map((d) => d.trackingNumber));
        for (const d of await bostaFromEcwid(state.processed)) if (!seen.has(d.trackingNumber)) raws.push(d);
        bostaSource += '+ecwid-tracked';
      }
    } catch (e) {
      console.warn('[sheet] Bosta listing unavailable, using Ecwid-tracked deliveries only:', e.message);
      raws = await bostaFromEcwid(state.processed);
      bostaSource = 'ecwid-tracked';
    }
    for (const d of raws) if (d?.trackingNumber) orders.push(normalizeBosta(d));
    await fillOnlinePaid(orders, state);
  }
  return { orders, bostaSource, bostaComplete, qpFresh, qpLastSeen };
}

// ---- sheet helpers ------------------------------------------------------------------

async function readPriceTable() {
  const rows = await sheets.getFormulas(SHEET_ID, `${q(ASSUMPTIONS)}!E4:F200`);
  return rows
    .map(([key, price]) => ({ key: String(key || '').trim(), price: Number(price) }))
    .filter((r) => r.key && r.price > 0);
}

function monthTabName(key) {
  const [y, m] = key.split('-').map(Number);
  return `${MONTHS_AR[m - 1]} ${y}`;
}

function findMonthTab(tabs, key) {
  const wanted = [monthTabName(key), LEGACY_TABS[key]].filter(Boolean);
  return tabs.find((t) => wanted.includes(t.title)) || null;
}

// Row numbers (1-based) of the total row and the summary rows, found by label.
// After new rows are added, the later steps (returns, fees, ads, purchases)
// read the same month tabs' layout; each tab is read once, to save quota.
let layoutCache = null;
async function readLayout(tab) {
  if (layoutCache?.has(tab)) return layoutCache.get(tab);
  const layout = await readLayoutFresh(tab);
  layoutCache?.set(tab, layout);
  return layout;
}

async function readLayoutFresh(tab) {
  const colC = await sheets.getValues(SHEET_ID, `${q(tab)}!C1:C400`);
  const find = (re, after = 0) => {
    const i = colC.findIndex((r, idx) => idx >= after && re.test(String(r?.[0] || '')));
    return i === -1 ? null : i + 1;
  };
  const total = find(new RegExp(`^${TOTAL_LABEL}$`));
  if (!total) throw new Error(`tab "${tab}" has no "${TOTAL_LABEL}" row in column C`);
  return {
    total,
    ads: find(/^مصاريف الإعلانات/, total),
    returns: find(/^أوردرات مرفوضة/, total),
    returnsCost: find(/^تكلفة المرتجعات/, total),
    other: find(/^مصاريف تانية/, total),
  };
}

async function existingIds(tab, col) {
  const vals = await sheets.getValues(SHEET_ID, `${q(tab)}!${col}1:${col}5000`);
  return new Set(vals.map((r) => String(r?.[0] || '').trim()).filter(Boolean));
}

const RETURN_COST_ESTIMATE = `${q(ASSUMPTIONS)}!$B$15`;
// Actual shipping cost of the month's returns (F) plus the estimate for
// returns whose cost isn't known (total D minus priced H).
const returnsCostFormula = (key) =>
  `=IFERROR(VLOOKUP("${key}",${q(RETURNS_TAB)}!$A:$H,6,FALSE),0)` +
  `+MAX(0,IFERROR(VLOOKUP("${key}",${q(RETURNS_TAB)}!$A:$H,4,FALSE),0)-IFERROR(VLOOKUP("${key}",${q(RETURNS_TAB)}!$A:$H,8,FALSE),0))*${RETURN_COST_ESTIMATE}`;
const returnsFormula = (key) => `=IFERROR(VLOOKUP("${key}",${q(RETURNS_TAB)}!$A:$D,4,FALSE),0)`;

// Month tabs with their "YYYY-MM" key, newest first.
function monthTabsOf(tabs) {
  return tabs
    .map((t) => {
      const k = Object.keys(LEGACY_TABS).find((lk) => LEGACY_TABS[lk] === t.title) ||
        (() => {
          const m = MONTHS_AR.findIndex((name) => t.title.startsWith(name + ' '));
          const y = Number(t.title.split(' ')[1]);
          return m >= 0 && y ? `${y}-${String(m + 1).padStart(2, '0')}` : null;
        })();
      return k ? { tab: t, key: k } : null;
    })
    .filter(Boolean)
    .sort((a, b) => b.key.localeCompare(a.key));
}

// Copies the most recent month tab, empties its data rows and points its
// summary at the new month.
async function createMonthTab(tabs, key) {
  const monthTabs = monthTabsOf(tabs);
  if (!monthTabs.length) throw new Error('no month tab to copy from');
  const source = monthTabs[0].tab;
  const name = monthTabName(key);

  const res = await sheets.batchUpdate(SHEET_ID, [
    { duplicateSheet: { sourceSheetId: source.sheetId, insertSheetIndex: 0, newSheetName: name } },
  ]);
  const sheetId = res.replies[0].duplicateSheet.properties.sheetId;

  // The copy must start with the standard block (title, legend, key, headers on
  // rows 1–4, empty row 5). If the source has extra rows above its headers,
  // drop them first so nothing below lands on the wrong row.
  const top = await sheets.getValues(SHEET_ID, `${q(name)}!A1:A12`);
  const headerRow = top.findIndex((r) => String(r?.[0] || '').trim() === 'التاريخ') + 1;
  if (headerRow > 4) {
    await sheets.batchUpdate(SHEET_ID, [{ deleteDimension: { range: { sheetId, dimension: 'ROWS', startIndex: 0, endIndex: headerRow - 4 } } }]);
    layoutCache?.delete(name);
  }

  const layout = await readLayout(name);
  const requests = [];
  // Keep one empty data row so the open-ended total formulas keep a range.
  if (layout.total - 1 > FIRST_DATA_ROW) {
    requests.push({
      deleteDimension: { range: { sheetId, dimension: 'ROWS', startIndex: FIRST_DATA_ROW, endIndex: layout.total - 1 } },
    });
  }
  requests.push({
    repeatCell: {
      range: { sheetId, startRowIndex: FIRST_DATA_ROW - 1, endRowIndex: FIRST_DATA_ROW, startColumnIndex: 0, endColumnIndex: 11 },
      cell: { userEnteredFormat: { backgroundColor: { red: 1, green: 1, blue: 1 } } },
      fields: 'userEnteredFormat.backgroundColor',
    },
  });
  await sheets.batchUpdate(SHEET_ID, requests);

  const after = await readLayout(name);
  const [y, m] = key.split('-').map(Number);
  await sheets.updateValues(SHEET_ID, `${q(name)}!A${FIRST_DATA_ROW}:Q${FIRST_DATA_ROW}`, [Array(17).fill('')]);
  await sheets.updateValues(SHEET_ID, `${q(name)}!A1`, [[`${MONTHS_AR[m - 1]} ${y} — الشوزات المباعة وسعر البيع بعد خصم الشحن`]]);
  await sheets.updateValues(SHEET_ID, `${q(name)}!A3`, [[`'${key}`]]);
  // Open-ended totals start at the empty row 5, so they survive the data rows
  // being removed (the source's own references may have pointed at a deleted row).
  const T = after.total;
  const sumCols = ['E', 'F', 'G', 'H', 'I', 'J', null, 'L', 'M', 'N', 'O', 'P'];
  await sheets.updateValues(SHEET_ID, `${q(name)}!E${T}:P${T}`, [sumCols.map((c) => (c ? `=SUM(${c}$${FIRST_DATA_ROW}:INDEX(${c}:${c},ROW()-1))` : ''))]);
  const colC = await sheets.getValues(SHEET_ID, `${q(name)}!C${T}:C${T + 40}`);
  const rowOf = (re) => { const i = colC.findIndex((r) => re.test(String(r?.[0] || ''))); return i === -1 ? null : T + i; };
  const range = `C$${FIRST_DATA_ROW}:INDEX(C:C,ROW(C${T})-1)`;
  const fixes = [[rowOf(/^عدد الأوردرات/), `=COUNTA(${range})`], [rowOf(/Roger/i), `=COUNTIF(${range},"*roger*")`], [rowOf(/Nike Court/i), `=COUNTIF(${range},"*nike court*")`]];
  for (const [r, f] of fixes) if (r) await sheets.updateValues(SHEET_ID, `${q(name)}!F${r}`, [[f]]);
  if (after.ads) await sheets.updateValues(SHEET_ID, `${q(name)}!C${after.ads}:F${after.ads}`, [['مصاريف الإعلانات (اكتبها هنا)', null, null, 0]]);
  if (after.returns) await sheets.updateValues(SHEET_ID, `${q(name)}!F${after.returns}`, [[returnsFormula(key)]]);
  if (after.returnsCost) await sheets.updateValues(SHEET_ID, `${q(name)}!F${after.returnsCost}`, [[returnsCostFormula(key)]]);
  // One-off expenses (flyers etc.) belong to the month they were paid in.
  if (after.other) await sheets.updateValues(SHEET_ID, `${q(name)}!C${after.other}:F${after.other}`, [['مصاريف تانية (اكتبها هنا)', null, null, 0]]);

  console.log(`[sheet] created month tab "${name}" from "${source.title}"`);
  await notifyMerchant(`📅 اتعمل تاب جديد في شيت المبيعات: ${name}. اكتب مصاريف الإعلانات بتاعة الشهر فيه.`);
  return { title: name, sheetId };
}

async function appendSales(tab, sheetId, sales) {
  const layout = await readLayout(tab.title);
  const T = layout.total;
  const n = sales.length;
  await sheets.batchUpdate(SHEET_ID, [
    { insertDimension: { range: { sheetId, dimension: 'ROWS', startIndex: T - 1, endIndex: T - 1 + n }, inheritFromBefore: true } },
    {
      repeatCell: {
        range: { sheetId, startRowIndex: T - 1, endRowIndex: T - 1 + n, startColumnIndex: 0, endColumnIndex: 11 },
        cell: { userEnteredFormat: { backgroundColor: { red: 1, green: 1, blue: 1 } } },
        fields: 'userEnteredFormat.backgroundColor',
      },
    },
    {
      // Day/month, whatever format the row above happened to have.
      repeatCell: {
        range: { sheetId, startRowIndex: T - 1, endRowIndex: T - 1 + n, startColumnIndex: 0, endColumnIndex: 1 },
        cell: { userEnteredFormat: { numberFormat: { type: 'DATE', pattern: 'dd/mm' } } },
        fields: 'userEnteredFormat.numberFormat',
      },
    },
  ]);
  const values = sales.map((s, i) => saleRowValues(s, T + i));
  await sheets.updateValues(SHEET_ID, `${q(tab.title)}!A${T}:Q${T + n - 1}`, values);

  // Keep the "(1 → 22)" day range in the title current.
  const [[title = ''] = []] = await sheets.getValues(SHEET_ID, `${q(tab.title)}!A1`);
  const lastDay = Number(sales[sales.length - 1].date.slice(8, 10));
  const m = title.match(/\(1 → (\d+)\)/);
  if (m && Number(m[1]) < lastDay) {
    await sheets.updateValues(SHEET_ID, `${q(tab.title)}!A1`, [[title.replace(m[0], `(1 → ${lastDay})`)]]);
  }
}

async function ensureReturnsTab(tabs) {
  if (tabs.some((t) => t.title === RETURNS_TAB)) return;
  await sheets.batchUpdate(SHEET_ID, [{ addSheet: { properties: { title: RETURNS_TAB, rightToLeft: true } } }]);
  await sheets.updateValues(SHEET_ID, `${q(RETURNS_TAB)}!A1:E1`, [['الشهر', 'مرتجع بوسطة', 'مرتجع QP', 'الإجمالي', 'آخر تحديث']]);
}

const COST_HEADERS = ['تكلفة شحن المرتجعات (فعلي)', 'مرتجعات اتعرف سعرها'];
const PRIVATE_HEADER = 'مرتجع مندوب خاص';

// Counts only ever go up: a refused shipment stays refused, while a month's
// early days eventually fall out of the carrier lookback window (Bosta: 45
// days, QP: 35), which would otherwise shrink an older month's count.
async function writeReturns(counts, bostaComplete, qpFresh, costs = {}) {
  const rows = await sheets.getFormulas(SHEET_ID, `${q(RETURNS_TAB)}!A1:I200`);
  if (String(rows[0]?.[5] || '') !== COST_HEADERS[0]) {
    await sheets.updateValues(SHEET_ID, `${q(RETURNS_TAB)}!F1:H1`, [[COST_HEADERS[0], null, COST_HEADERS[1]]]);
  }
  if (String(rows[0]?.[8] || '') !== PRIVATE_HEADER) await sheets.updateValues(SHEET_ID, `${q(RETURNS_TAB)}!I1`, [[PRIVATE_HEADER]]);
  const stamp = new Date().toLocaleString('en-GB', { timeZone: 'Africa/Cairo' });
  for (const [key, c] of Object.entries(counts)) {
    let r = rows.findIndex((row) => String(row?.[0] || '') === key) + 1;
    if (!r) {
      r = rows.length + 1;
      rows.push([key]);
      await sheets.updateValues(SHEET_ID, `${q(RETURNS_TAB)}!A${r}:D${r}`, [[`'${key}`, 0, 0, `=B${r}+C${r}+N(I${r})`]]);
    }
    // Only overwrite Bosta's count when the full Bosta listing was available.
    const prev = rows[r - 1] || [];
    const bosta = Math.max(Number(prev[1]) || 0, c.bosta);
    const qp = Math.max(Number(prev[2]) || 0, c.qp);
    if (bostaComplete && bosta !== Number(prev[1])) await sheets.updateValues(SHEET_ID, `${q(RETURNS_TAB)}!B${r}`, [[bosta]]);
    // Only overwrite QP's count when the QP scraper has synced recently.
    if (qpFresh && qp !== Number(prev[2])) await sheets.updateValues(SHEET_ID, `${q(RETURNS_TAB)}!C${r}`, [[qp]]);
    // Private-courier returns (column I), and the total includes them.
    const priv = Math.max(Number(prev[8]) || 0, c.private || 0);
    if (priv !== (Number(prev[8]) || 0)) await sheets.updateValues(SHEET_ID, `${q(RETURNS_TAB)}!I${r}`, [[priv]]);
    if (!/I\d/.test(String(prev[3] || ''))) await sheets.updateValues(SHEET_ID, `${q(RETURNS_TAB)}!D${r}`, [[`=B${r}+C${r}+N(I${r})`]]);
    // Never replace a month's cost with one built from fewer returns (older
    // months were filled from carrier exports and only partly seen here).
    const cost = costs[key];
    if (cost && cost.priced >= (Number(prev[7]) || 0) && (cost.total !== Number(prev[5]) || cost.priced !== Number(prev[7]))) {
      await sheets.updateValues(SHEET_ID, `${q(RETURNS_TAB)}!F${r}:H${r}`, [[cost.total, null, cost.priced]]);
    }
    await sheets.updateValues(SHEET_ID, `${q(RETURNS_TAB)}!E${r}`, [[stamp]]);
  }
}

// Points each month tab's "تكلفة المرتجعات" cell at the actual-cost formula.
async function ensureReturnsCostFormulas(tabs) {
  for (const { tab, key } of monthTabsOf(tabs)) {
    const layout = await readLayout(tab.title);
    if (!layout.returnsCost) continue;
    const want = returnsCostFormula(key);
    const [[current = ''] = []] = await sheets.getFormulas(SHEET_ID, `${q(tab.title)}!F${layout.returnsCost}`);
    if (String(current) !== want) await sheets.updateValues(SHEET_ID, `${q(tab.title)}!F${layout.returnsCost}`, [[want]]);
  }
}

// ---- actual Bosta fees ----------------------------------------------------------------

const MAX_FEE_READS = Number(process.env.SHEET_SYNC_MAX_FEE_READS || 150);

// Bosta's list endpoint has no fee; read single deliveries for the ones that
// need it (new sales, and returns not yet priced), within a per-run budget.
async function fillBostaFees(items, state) {
  let reads = 0;
  for (const it of items) {
    if (it.carrier !== 'bosta' || it.fee > 0) continue;
    const cached = state.fees?.[it.id];
    if (cached?.fee > 0) { it.fee = cached.fee; it.customerPaid = cached.customerPaid || 0; continue; }
    if (reads >= MAX_FEE_READS) continue;
    reads++;
    try {
      const st = await getDeliveryState(it.id.replace(/^bosta:/, ''));
      const fee = bostaFee(st?.raw);
      if (fee > 0) {
        it.fee = fee;
        it.customerPaid = bostaCustomerPaid(st.raw);
        (state.fees ||= {})[it.id] = { fee, customerPaid: it.customerPaid, at: new Date().toISOString() };
      }
    } catch (e) {
      console.warn(`[sheet] Bosta fee read failed for ${it.id}:`, e.message);
    }
  }
  return reads;
}


// ---- ad spend (Meta Ads Manager) ------------------------------------------------------

const AD_TAX_CELL = `${q(ASSUMPTIONS)}!$B$16`;

const MONEY_SHEET_ID = process.env.MONEY_SHEET_ID || '';
const MONEY_TAB = 'الحركات';
async function syncPersonalMoney(tabs) {
  if (!MONEY_SHEET_ID) return { skipped: 'MONEY_SHEET_ID not set' };
  const today = cairoToday();
  const month = today.slice(0, 7);
  const [y, m] = month.split('-').map(Number);
  const prev = `${m === 1 ? y - 1 : y}-${String(m === 1 ? 12 : m - 1).padStart(2, '0')}`;
  const start = process.env.MONEY_PROFIT_START || '2026-11-01';
  const wanted = [];
  const daily = [];
  // Partners tab: rows 4-6 = partners (B = rate up to the switch date, C = rate from it),
  // E3 = switch date, B7 = start date. Ad tax % from الافتراضات B16.
  const pt = await sheets.getRawValues(SHEET_ID, `'نسب الشركاء'!B3:E7`).catch(() => []);
  const sumCol = (c) => [1, 2, 3].reduce((t, r) => t + (Number(pt?.[r]?.[c]) || 0), 0);
  const pctOld = sumCol(0), pctNew = sumCol(1);
  const switchOn = typeof pt?.[0]?.[3] === 'number' ? serialToDate(pt[0][3]) : '9999-12-31';
  const pStart = typeof pt?.[4]?.[0] === 'number' ? serialToDate(pt[4][0]) : '9999-12-31';
  const pctOn = (d) => (d >= switchOn ? pctNew : pctOld);
  const tax = Number((await sheets.getRawValues(SHEET_ID, `'الافتراضات'!B16`).catch(() => []))?.[0]?.[0]) || 0;
  for (const key of [prev, month]) {
    const tab = findMonthTab(tabs, key);
    if (!tab || key < start.slice(0, 7)) continue;
    const layout = await readLayout(tab.title);
    const rows = await sheets.getRawValues(SHEET_ID, `${q(tab.title)}!A${FIRST_DATA_ROW}:J${layout.total - 1}`);
    const profit = profitByDay(rows, serialToDate);
    const orders = ordersByDay(rows, serialToDate);
    const ads = metaAdsConfigured() ? await dailySpend(key) : {};
    const days = new Set([...Object.keys(profit), ...Object.keys(ads)]);
    for (const d of days) {
      if (d < start || d > today || !d.startsWith(key)) continue; // today's row keeps updating through the day
      const p = profit[d] || 0, a = (ads[d] || 0) * (1 + tax);
      if (!p && !a) continue;
      daily.push(dailyRow(d, orders[d], p, a, d >= pStart ? pctOn(d) : 0));
    }
  }
  const salary = Number(process.env.MONEY_SALARY || 0);
  const salaryDay = Number(process.env.MONEY_SALARY_DAY || 1);
  if (salary > 0 && Number(today.slice(8, 10)) >= salaryDay && `${month}-01` >= start.slice(0, 7) + '-01') wanted.push(salaryRow(month, salaryDay, salary));
  const existing = await sheets.getRawValues(MONEY_SHEET_ID, `'${MONEY_TAB}'!A2:K5000`);
  const { updates, appends } = planUpserts(existing, wanted);
  if (updates.length) await sheets.batchUpdateValues(MONEY_SHEET_ID, updates.map((u) => ({ range: `'${MONEY_TAB}'!A${u.row}:K${u.row}`, values: [u.values] })));
  if (appends.length) await sheets.appendValues(MONEY_SHEET_ID, `'${MONEY_TAB}'!A1:K1`, appends, { overwrite: true });
  // The daily breakdown table: الحركات!M:T, beside the transactions.
  const head = await sheets.getRawValues(MONEY_SHEET_ID, `'${MONEY_TAB}'!M1:T1`);
  if (!head?.[0]?.[0]) await sheets.updateValues(MONEY_SHEET_ID, `'${MONEY_TAB}'!M1:T1`, [DAILY_HEADERS]);
  daily.sort((a, b) => a[0].localeCompare(b[0]));
  const dExisting = await sheets.getRawValues(MONEY_SHEET_ID, `'${MONEY_TAB}'!M2:T2000`);
  const dp = planDaily(dExisting, daily);
  if (dp.updates.length) await sheets.batchUpdateValues(MONEY_SHEET_ID, dp.updates.map((u) => ({ range: `'${MONEY_TAB}'!M${u.row}:T${u.row}`, values: [u.values] })));
  if (dp.appends.length) await sheets.appendValues(MONEY_SHEET_ID, `'${MONEY_TAB}'!M1:T1`, dp.appends, { overwrite: true });
  return { days: wanted.length, updated: updates.length, added: appends.length, daily: { updated: dp.updates.length, added: dp.appends.length } };
}

function cairoToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}


// Replaces the shipping estimate with Bosta's actual fee on rows already in
// the current month's tab (and last month's during its first 3 days): rows
// added before the fee was known, or before actual fees were read at all.
async function backfillBostaFees(tabs, state, dryRun) {
  // Every month tab, newest first: rows still on the estimate get Bosta's
  // actual fee (reads are capped per run, so older months fill in over a few
  // hours; fees are cached once known).
  const items = [];
  for (const { tab } of monthTabsOf(tabs)) {
    const layout = await readLayout(tab.title);
    const last = layout.total - 1;
    if (last < FIRST_DATA_ROW) continue;
    const rows = await sheets.getFormulas(SHEET_ID, `${q(tab.title)}!A${FIRST_DATA_ROW}:Q${last}`);
    rows.forEach((row, i) => {
      const id = String(row?.[16] || '');
      const g = String(row?.[6] ?? '');
      // Still on an estimate: the old $B$9 formula, or a number written with the "شحن تقديري" note.
      const estimated = g.includes('$B$9') || /شحن تقديري/.test(String(row?.[10] || ''));
      if (id.startsWith('bosta:') && estimated) {
        items.push({ id, carrier: 'bosta', fee: null, tab: tab.title, r: FIRST_DATA_ROW + i, note: String(row?.[10] || '') });
      }
    });
  }
  const out = { updated: 0, pending: 0 };
  if (!items.length) return out;
  await fillBostaFees(items, state);
  for (const it of items) {
    if (!(it.fee > 0)) { out.pending++; continue; }
    out.updated++;
    if (dryRun) continue;
    const note = it.note.replace(/شحن تقديري\s*(·\s*)?/, '').trim();
    await sheets.updateValues(SHEET_ID, `${q(it.tab)}!G${it.r}`, [[it.fee]]);
    if (note !== it.note) await sheets.updateValues(SHEET_ID, `${q(it.tab)}!K${it.r}`, [[note]]);
  }
  return out;
}

// Writes each month's Meta spend into its tab's ad-spend cell: the current
// month, plus last month during the first 3 days (late-arriving charges).
async function syncAdSpend(tabs, dryRun) {
  if (!metaAdsConfigured()) return { skipped: 'META_ADS_TOKEN / META_AD_ACCOUNT_ID not set' };
  const today = cairoToday();
  const keys = [monthKey(today)];
  if (Number(today.slice(8, 10)) <= 3) {
    const [y, m] = today.split('-').map(Number);
    keys.push(m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`);
  }
  // Plus any older month whose ad-spend cell hasn't been filled from Meta yet
  // (e.g. months added by hand from carrier exports).
  for (const { tab, key } of monthTabsOf(tabs)) {
    if (keys.includes(key)) continue;
    const layout = await readLayout(tab.title);
    if (!layout.ads) continue;
    const [[cur = ''] = []] = await sheets.getFormulas(SHEET_ID, `${q(tab.title)}!F${layout.ads}`);
    if (!/^=\d+\*\(1\+/.test(String(cur))) keys.push(key);
  }
  const out = {};
  for (const key of keys) {
    const tab = findMonthTab(tabs, key);
    if (!tab) { out[key] = { skipped: 'no tab for this month yet' }; continue; }
    const { spend, currency } = await monthSpend(key);
    out[key] = { spend, currency };
    if (currency && currency !== 'EGP') { out[key].skipped = `ad account currency is ${currency}, not EGP`; continue; }
    if (dryRun) continue;
    const layout = await readLayout(tab.title);
    if (!layout.ads) { out[key].skipped = 'no ad-spend row in this tab'; continue; }
    const formula = `=${spend}*(1+${AD_TAX_CELL})`;
    const [[current = ''] = []] = await sheets.getFormulas(SHEET_ID, `${q(tab.title)}!F${layout.ads}`);
    if (String(current) === formula) continue;
    const upTo = key === monthKey(today) ? `لحد ${today.slice(8, 10)}/${today.slice(5, 7)}` : 'الشهر كامل';
    await sheets.updateValues(SHEET_ID, `${q(tab.title)}!C${layout.ads}:F${layout.ads}`, [[`مصاريف الإعلانات (من Ads Manager، ${upTo})`, null, null, formula]]);
    out[key].written = true;
  }
  return out;
}

// Stock bought up front: count pairs sold since each purchase (see purchases.js).
async function syncPurchases(tabs, dryRun) {
  if (!tabs.some((t) => t.title === PURCHASES_TAB)) return { skipped: `no "${PURCHASES_TAB}" tab` };
  const today = cairoToday();
  const year = Number(today.slice(0, 4));
  const rows = await sheets.getFormulas(SHEET_ID, `${q(PURCHASES_TAB)}!A${P_FIRST}:W500`);
  const purchases = rows
    .map((r, i) => ({ row: P_FIRST + i, date: parseDate(r?.[0], year), key: String(r?.[1] || '').trim(), price: Number(r?.[2]) || 0, qty: Number(r?.[3]) || 0, raw: r || [],
      manual: typeof r?.[15] === 'number' ? r[15] : null, countedOn: parseDate(r?.[22], year) }))
    .filter((p) => p.key && p.qty > 0);
  if (!purchases.length) return { purchases: 0 };
  const from = purchases.map((p) => p.date).filter(Boolean).sort()[0];
  if (!from) return { purchases: purchases.length, skipped: 'no purchase date' };

  // Sales since the oldest purchase, with what the carrier paid out (column H, after shipping).
  const sales = [];
  for (const { tab, key } of monthTabsOf(tabs)) {
    if (key < from.slice(0, 7)) continue;
    const { total } = await readLayout(tab.title);
    if (total <= FIRST_DATA_ROW) continue;
    const data = await sheets.getRawValues(SHEET_ID, `${q(tab.title)}!A${FIRST_DATA_ROW}:P${total - 1}`);
    for (const r of data) {
      if (!r?.[2]) continue;
      // Rows added by hand may hold the day as text ("07/12"): read it in the tab's month/year.
      const date = typeof r[0] === 'number' ? serialToDate(r[0])
        : /^\d{1,2}\/\d{1,2}$/.test(String(r[0] || '').trim()) ? parseDate(String(r[0]).trim(), Number(key.slice(0, 4))) : null;
      if (!date) continue;
      sales.push({ date, name: String(r[2]), pairs: r.slice(11, 16), net: Number(r[7]) || 0, insoles: Number(r[4]) || 0 });
    }
  }
  const result = allocate(purchases, sales);

  const writes = [];
  const cycleRows = [];
  const summary = {};
  const speeds = [];
  for (const p of purchases) {
    const { last, units } = result[p.row];
    // Column P: pairs sold as counted by hand — wins over the automatic count.
    // With a "counted on" date (W) the count is the start and later sales add on.
    const manual = p.countedOn && p.manual != null ? result[p.row].sold : (typeof p.raw[15] === 'number' ? p.raw[15] : null);
    const sold = manual ?? result[p.row].sold;
    const f = rowFormulas(p.row);
    const cash = p.date ? cashCycles(p, adjustUnits(units, manual, today), today, CYCLE_MONTHS) : { collected: 0, paidBackOn: null, cycles: [] };
    const asDate = (v) => (typeof v === 'number' ? serialToDate(v) : String(v || ''));
    if (p.raw[5] !== sold || asDate(p.raw[10]) !== (last || '')) {
      writes.push({ range: `${q(PURCHASES_TAB)}!F${p.row}`, values: [[sold]] });
      writes.push({ range: `${q(PURCHASES_TAB)}!K${p.row}`, values: [[last || '']] });
    }
    if (p.raw[11] !== cash.collected || asDate(p.raw[14]) !== (cash.paidBackOn || '')) {
      writes.push({ range: `${q(PURCHASES_TAB)}!L${p.row}`, values: [[cash.collected]] });
      writes.push({ range: `${q(PURCHASES_TAB)}!O${p.row}`, values: [[cash.paidBackOn || '']] });
    }
    if (p.raw[4] !== f.E) writes.push({ range: `${q(PURCHASES_TAB)}!E${p.row}`, values: [[f.E]] });
    if (p.raw[6] !== f.G || p.raw[9] !== f.J) writes.push({ range: `${q(PURCHASES_TAB)}!G${p.row}:J${p.row}`, values: [[f.G, f.H, f.I, f.J]] });
    if (p.raw[12] !== f.M || p.raw[13] !== f.N) writes.push({ range: `${q(PURCHASES_TAB)}!M${p.row}:N${p.row}`, values: [[f.M, f.N]] });
    // Columns T–V: pairs sold per month, what to do, rank (filled after the loop).
    const sp = speed({ date: p.date, qty: p.qty, sold, cleared: Number(p.raw[16]) || 0 }, today);
    if (sp) speeds.push({ row: p.row, ...sp, raw: p.raw });
    const name = p.key.split('|')[0].trim();
    const dmy = (d) => `'${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
    for (const c of cash.cycles) cycleRows.push([name, dmy(p.date), c.n, dmy(c.from), dmy(c.to), c.sold, c.collected, c.cum, c.recovered, c.left, c.profit]);
    summary[`${name} (${p.date})`] = { sold: `${sold}/${p.qty}`, matched: result[p.row].sold, manual, collected: cash.collected, cost: p.price * p.qty, paidBackOn: cash.paidBackOn, perMonth: sp?.perMonth, verdict: sp?.verdict };
  }

  // Rank by speed: still-early batches go last, the rest fastest first.
  [...speeds].sort((a, b) => (a.verdict === 'لسه بدري') - (b.verdict === 'لسه بدري') || b.perMonth - a.perMonth)
    .forEach((x, i) => {
      const vals = [x.perMonth, x.verdict, i + 1];
      if (x.raw[19] !== vals[0] || x.raw[20] !== vals[1] || x.raw[21] !== vals[2]) writes.push({ range: `${q(PURCHASES_TAB)}!T${x.row}:V${x.row}`, values: [vals] });
    });
  const head = await sheets.getRawValues(SHEET_ID, `${q(PURCHASES_TAB)}!T${P_FIRST - 1}:V${P_FIRST - 1}`);
  if (String(head?.[0]?.[0] || '') !== SPEED_HEADERS[0]) writes.push({ range: `${q(PURCHASES_TAB)}!T${P_FIRST - 1}:V${P_FIRST - 1}`, values: [SPEED_HEADERS] });

  if (!dryRun) {
    // Columns T–V (speed) need 22 columns; a tab made by hand may have fewer,
    // and then the whole write would be refused.
    const ptab = tabs.find((t) => t.title === PURCHASES_TAB);
    const cols = ptab?.gridProperties?.columnCount || 0;
    if (ptab && cols < 22) await sheets.batchUpdate(SHEET_ID, [{ appendDimension: { sheetId: ptab.sheetId, dimension: 'COLUMNS', length: 22 - cols } }]);
    // One call for all the cells, so it doesn't eat the per-minute write quota.
    await sheets.batchUpdateValues(SHEET_ID, writes);
    // The cycles tab is rebuilt every run.
    if (!tabs.some((t) => t.title === CYCLES_TAB)) {
      await sheets.batchUpdate(SHEET_ID, [{ addSheet: { properties: { title: CYCLES_TAB, rightToLeft: true, gridProperties: { frozenRowCount: 1 } } } }]);
    }
    await sheets.clearValues(SHEET_ID, `${q(CYCLES_TAB)}!A1:K2000`);
    await sheets.updateValues(SHEET_ID, `${q(CYCLES_TAB)}!A1:K${cycleRows.length + 1}`, [CYCLE_HEADERS, ...cycleRows]);
  }
  // Stock sitting more than two months → WhatsApp alert (once, then weekly).
  const stale = staleStock(purchases.map((p) => ({
    key: p.key, date: p.date, qty: p.qty, price: p.price,
    sold: p.countedOn && p.manual != null ? result[p.row].sold : (typeof p.raw[15] === 'number' ? p.raw[15] : result[p.row].sold),
    liquidated: Number(p.raw[16]) || 0, last: result[p.row].last,
  })), today, loadState().stockAlerts || {});
  const due = stale.filter((x) => x.due);
  if (due.length && !dryRun) {
    try {
      await notifyMerchant(staleMessage(due));
      const st = loadState();
      st.stockAlerts = { ...(st.stockAlerts || {}), ...Object.fromEntries(due.map((x) => [x.id, today])) };
      saveState(st);
    } catch (e) { console.warn('[sheet] stale stock alert failed:', e.message); }
  }

  return { purchases: purchases.length, salesScanned: sales.length, summary, stale: stale.map(({ name, age, left, value, due: d }) => ({ name, age, left, value, alertedNow: d && !dryRun })), cellsWritten: dryRun ? 0 : writes.length, cycles: cycleRows.length };
}

// ---- main ---------------------------------------------------------------------------

let running = false;

export async function runSheetSync({ force = false, dryRun = DRY_RUN } = {}) {
  if (!ENABLED || !SHEET_ID || !sheets.sheetsConfigured()) return { skipped: 'not configured' };
  if (running) return { skipped: 'already running' };
  const state = loadState();
  if (!force && state.lastRunAt && Date.now() - new Date(state.lastRunAt).getTime() < EVERY_MS) {
    return { skipped: 'throttled' };
  }

  running = true;
  layoutCache = null;
  try {
    const priceTable = await readPriceTable();
    const { orders, bostaSource, bostaComplete, qpFresh, qpLastSeen } = await gatherOrders(state);

    const sales = [];
    const reviews = [];
    const returnCounts = {};
    const returnsSeen = [];
    const tally = {};
    const latestDelivered = [];
    const startMonth = monthKey(START);
    for (const n of orders) {
      const c = classify(n, priceTable);
      if (n.paidOnline && c.action === 'sale') c.note = [`مدفوع أونلاين · السعر من Ecwid #${n.paidOnline}`, c.note].filter(Boolean).join(' · ');
      tally[`${n.carrier}:${c.action}`] = (tally[`${n.carrier}:${c.action}`] || 0) + 1;
      if (n.deliveredDate) latestDelivered.push({ id: n.id, delivered: n.deliveredDate, action: c.action, amount: n.amount });
      if (c.action === 'return') {
        const key = monthKey(c.date);
        if (!key || key < startMonth) continue;
        returnCounts[key] ||= { bosta: 0, qp: 0, private: 0 };
        returnCounts[key][c.carrier]++;
        returnsSeen.push(c);
      } else if ((c.action === 'sale' || c.action === 'review') && c.date && c.date >= START && !state.processed[c.id]) {
        (c.action === 'sale' ? sales : reviews).push(c);
      }
    }

    // Ecwid orders set to Returned by hand (private courier) → returns, 200 shipping each.
    let privateReturns = { found: 0 };
    if (process.env.ECWID_STORE_ID && process.env.ECWID_API_TOKEN && String(process.env.PRIVATE_AUTO ?? 'true') !== 'false') {
      try {
        const { manualPrivateReturns } = await import('./private_delivered.js');
        const pr = await manualPrivateReturns();
        for (const c of pr) {
          const key = monthKey(c.date);
          if (!key || key < startMonth) continue;
          (state.privateReturns ||= {})[c.id] = key; // remembered: counts must not drop when it leaves the lookback
          returnsSeen.push(c);
        }
        privateReturns = { found: pr.length };
      } catch (e) {
        console.warn('[sheet] private-courier returns unavailable:', e.message);
        privateReturns = { error: e.message };
      }
    }
    for (const key of Object.values(state.privateReturns || {})) {
      if (!key || key < startMonth) continue;
      returnCounts[key] ||= { bosta: 0, qp: 0, private: 0 };
      returnCounts[key].private = (returnCounts[key].private || 0) + 1;
    }

    // Ecwid orders marked Delivered by hand (private courier) → sales too.
    let privateAuto = { added: 0, skipped: [] };
    if (process.env.ECWID_STORE_ID && process.env.ECWID_API_TOKEN && String(process.env.PRIVATE_AUTO ?? 'true') !== 'false') {
      try {
        const pv = await manualPrivateSales(priceTable);
        for (const c of pv.sales) {
          if (state.processed[c.id]) continue;
          if (c.action === 'sale') sales.push(c);
          else if (c.action === 'review') reviews.push(c);
        }
        privateAuto = { found: pv.sales.length, skipped: pv.skipped };
      } catch (e) {
        console.warn('[sheet] hand-marked Ecwid deliveries unavailable:', e.message);
        privateAuto = { error: e.message };
      }
    }

    // Actual Bosta fees: new sales first, then returns still unpriced.
    const feeReads = await fillBostaFees(
      [...sales, ...returnsSeen.filter((r) => state.returns?.[r.id]?.cost == null)],
      state
    );

    // Every return ever seen is remembered with its month and actual cost, so
    // a month's cost total doesn't shrink when its early days fall out of the
    // carrier lookback windows.
    state.returns ||= {};
    for (const r of returnsSeen) {
      const prev = state.returns[r.id];
      const cost = returnCost(r);
      if (!prev || (prev.cost == null && cost != null)) {
        state.returns[r.id] = { month: monthKey(r.date), carrier: r.carrier, cost };
      }
    }
    const returnCosts = {};
    for (const r of Object.values(state.returns)) {
      if (!r.month || r.month < startMonth) continue;
      const m = (returnCosts[r.month] ||= { total: 0, priced: 0 });
      if (r.cost != null) { m.total += r.cost; m.priced++; }
    }

    let tabs = await sheets.getTabs(SHEET_ID);
    // Every shipment id already anywhere in the sheet: month tabs (column Q) + review tab (column G).
    const known = tabs.some((t) => t.title === REVIEW_TAB) ? await existingIds(REVIEW_TAB, 'G') : new Set();
    for (const t of monthTabsOf(tabs)) for (const id of await existingIds(t.tab.title, 'Q')) known.add(id);

    // Sales, grouped by month tab.
    const byMonth = {};
    for (const s of sales) (byMonth[monthKey(s.date)] ||= []).push(s);
    const added = [];
    for (const key of Object.keys(byMonth).sort()) {
      let tab = findMonthTab(tabs, key);
      const fresh = byMonth[key]
        .filter((s) => !known.has(s.id))
        .sort((a, b) => a.date.localeCompare(b.date));
      if (!fresh.length) continue;
      if (dryRun) { added.push(...fresh); continue; }
      if (!tab) {
        tab = await createMonthTab(tabs, key);
        tabs = await sheets.getTabs(SHEET_ID);
      }
      await appendSales(tab, tab.sheetId, fresh);
      added.push(...fresh);
      for (const s of fresh) state.processed[s.id] = { action: 'sale', at: new Date().toISOString() };
    }

    // Review items.
    const newReviews = reviews.filter((r) => !known.has(r.id)).sort((a, b) => a.date.localeCompare(b.date));
    if (newReviews.length && !dryRun) {
      if (!tabs.some((t) => t.title === REVIEW_TAB)) {
        await sheets.batchUpdate(SHEET_ID, [{ addSheet: { properties: { title: REVIEW_TAB, rightToLeft: true } } }]);
        await sheets.updateValues(SHEET_ID, `${q(REVIEW_TAB)}!A1:H1`, [['التاريخ', 'شركة الشحن', 'الوصف', 'المحصّل', 'الشحن', 'السبب', 'رقم الشحنة', 'اتراجع؟']]);
      }
      await sheets.appendValues(SHEET_ID, `${q(REVIEW_TAB)}!A1:H1`, newReviews.map(reviewRowValues));
      for (const r of newReviews) state.processed[r.id] = { action: 'review', at: new Date().toISOString() };
    }

    // From here on no rows are added to month tabs, so each tab's layout is
    // read once for the rest of the run (saves ~40 reads of the 60/minute quota).
    layoutCache = new Map();

    // Return counts.
    // Never lets a returns-tab problem stop the steps after it (fees, ad spend, purchases).
    if (!dryRun && Object.keys(returnCounts).length) {
      try {
        await ensureReturnsTab(tabs);
        await writeReturns(returnCounts, bostaComplete, qpFresh, returnCosts);
        await ensureReturnsCostFormulas(await sheets.getTabs(SHEET_ID));
      } catch (e) {
        console.warn('[sheet] returns tab update failed:', e.message);
      }
    }

    // Actual Bosta fees on rows still showing the estimate.
    let feeBackfill;
    try {
      feeBackfill = await backfillBostaFees(await sheets.getTabs(SHEET_ID), state, dryRun);
    } catch (e) {
      feeBackfill = { error: e.message };
      console.warn('[sheet] Bosta fee backfill failed:', e.message);
    }

    // Ad spend from Meta Ads Manager (never blocks the rest of the sync).
    let adSpend;
    const tabsNow = await sheets.getTabs(SHEET_ID);
    try {
      adSpend = await syncAdSpend(tabsNow, dryRun);
    } catch (e) {
      adSpend = { error: e.message };
      console.warn('[sheet] ad spend sync failed:', e.message);
      // A Meta failure (usually an expired token) would otherwise go unnoticed:
      // tell the merchant, once a day.
      if (/Meta/.test(e.message) && !dryRun && state.metaAlertOn !== cairoToday()) {
        state.metaAlertOn = cairoToday();
        await notifyMerchant(`⚠️ مصاريف الإعلانات في الشيت مش بتتحدّث: ميتا رفضت الطلب.\n${e.message.slice(0, 200)}\nغالباً التوكن (META_ADS_TOKEN) انتهى — اعمل توكن جديد وحطه في Render.`).catch(() => {});
      }
    }

    // Stock bought up front: how much of it has sold (never blocks the rest).
    let purchases;
    try {
      purchases = await syncPurchases(tabsNow, dryRun);
    } catch (e) {
      purchases = { error: e.message };
      console.warn('[sheet] purchases sync failed:', e.message);
    } finally {
      layoutCache = null;
    }

    // Personal money sheet: daily 499K profit + outside salary (never blocks the rest).
    let personal;
    try {
      personal = dryRun ? { skipped: 'dry run' } : await syncPersonalMoney(tabsNow);
    } catch (e) {
      personal = { error: e.message };
      console.warn('[sheet] personal money sync failed:', e.message);
    }

    const result = {
      at: new Date().toISOString(),
      dryRun,
      personal,
      privateAuto,
      bostaSource,
      bostaComplete,
      qpFresh,
      qpLastSyncedAt: qpLastSeen || null,
      ordersSeen: orders.length,
      byAction: tally,
      latestDelivered: latestDelivered.sort((a, b) => b.delivered.localeCompare(a.delivered)).slice(0, 8),
      salesAdded: added.map((s) => ({ id: s.id, date: s.date, name: s.name, amount: s.amount })),
      reviewAdded: newReviews.map((r) => ({ id: r.id, date: r.date, reason: r.reason, amount: r.amount })),
      returnCounts,
      privateReturns,
      returnCosts,
      bostaFeeReads: feeReads,
      feeBackfill,
      adSpend,
      purchases,
    };
    state.lastRunAt = result.at;
    state.lastResult = result;
    // syncPurchases saves its alert log itself — keep it.
    state.stockAlerts = { ...(state.stockAlerts || {}), ...(loadState().stockAlerts || {}) };
    if (!dryRun) saveState(state);

    console.log(`[sheet] sync: +${added.length} sales, +${newReviews.length} for review, bosta via ${bostaSource}${dryRun ? ' (dry run)' : ''}`);
    if (!dryRun && (added.length || newReviews.length)) {
      let totals = '';
      try { totals = await todayTotals(); } catch (e) { console.warn('[sheet] today totals failed:', e.message); }
      await notifyMerchant(
        `📊 شيت المبيعات: اتضاف ${added.length} أوردر${newReviews.length ? `، و${newReviews.length} محتاجين مراجعة في تاب "${REVIEW_TAB}"` : ''}.${totals ? `\n\n${totals}` : ''}`
      );
    }
    return result;
  } finally {
    running = false;
    layoutCache = null;
  }
}

async function todayTotals() {
  const now = new Date(Date.now() + 2 * 3600_000); // Cairo (UTC+2)
  const key = now.toISOString().slice(0, 7);
  const day = `${now.toISOString().slice(8, 10)}/${now.toISOString().slice(5, 7)}`;
  const tab = monthTabName(key);
  const { total } = await readLayoutFresh(tab);
  const rows = await sheets.getValues(SHEET_ID, `${q(tab)}!A${FIRST_DATA_ROW}:H${total - 1}`);
  return todayTotalsText(todayTotalsFrom(rows, day));
}

// Called from the poller every cycle; self-throttled to SHEET_SYNC_INTERVAL_MINUTES.
export async function maybeRunSheetSync() {
  try {
    await runSheetSync();
  } catch (err) {
    console.error('[sheet] sync failed:', err.message);
    const state = loadState();
    state.lastRunAt = new Date().toISOString(); // don't hammer on a persistent error
    state.lastError = { at: state.lastRunAt, message: err.message };
    saveState(state);
  }
}

// ---- dashboard routes (mounted behind Basic Auth) ---------------------------------

export const sheetSyncRouter = Router();

// Last run's result.
sheetSyncRouter.get('/status', (_req, res) => {
  const s = loadState();
  res.json({
    configured: Boolean(SHEET_ID && sheets.sheetsConfigured()),
    serviceAccount: sheets.serviceAccountEmail(),
    start: START,
    everyMinutes: EVERY_MS / 60_000,
    lastRunAt: s.lastRunAt,
    lastResult: s.lastResult,
    lastError: s.lastError || null,
    processedCount: Object.keys(s.processed || {}).length,
  });
});

// Read-only audit: every Bosta / QP delivery the carriers report for a month,
// and whether it is in the sheet (month tabs column Q, review tab column G).
// /dashboard/sheet-sync/audit?month=2026-11
sheetSyncRouter.get('/audit', async (req, res) => {
  try {
    const month = /^\d{4}-\d{2}$/.test(req.query.month || '') ? req.query.month : monthKey(new Date().toISOString().slice(0, 10));
    const state = loadState();
    const priceTable = await readPriceTable();
    const g = await gatherOrders(state);
    const tabs = await sheets.getTabs(SHEET_ID);
    const known = tabs.some((t) => t.title === REVIEW_TAB) ? await existingIds(REVIEW_TAB, 'G') : new Set();
    for (const t of monthTabsOf(tabs)) for (const id of await existingIds(t.tab.title, 'Q')) known.add(id);
    const rows = [];
    const tally = {};
    for (const n of g.orders) {
      const c = classify(n, priceTable);
      const date = c.date || n.deliveredDate || null;
      if (!date || monthKey(date) !== month) continue;
      tally[`${n.carrier}:${c.action}`] = (tally[`${n.carrier}:${c.action}`] || 0) + 1;
      if (c.action !== 'sale' && c.action !== 'review') continue;
      rows.push({ id: c.id || n.id, carrier: n.carrier, action: c.action, date, amount: n.amount, name: String(c.name || n.description || '').slice(0, 60), inSheet: known.has(c.id || n.id), processed: Boolean(state.processed[c.id || n.id]) });
    }
    const missing = rows.filter((r) => !r.inSheet);
    res.json({ month, bostaSource: g.bostaSource, bostaComplete: g.bostaComplete, qpFresh: g.qpFresh, qpLastSeen: g.qpLastSeen, lookbackDays: BOSTA_LOOKBACK_DAYS, tally, deliveredSalesOrReview: rows.length, missingCount: missing.length, missing, sheetIds: known.size });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Run now. ?dry=1 shows what would be written without touching the sheet.
sheetSyncRouter.get('/run', async (req, res) => {
  try {
    res.json(await runSheetSync({ force: true, dryRun: req.query.dry === '1' || DRY_RUN }));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Which Bosta listing endpoint works on this account, and what fields it returns.
// ?tracking=123 also shows the field layout of one delivery from the single read.
// Ecwid orders delivered by a private courier → sales rows.
// /dashboard/sheet-sync/add-private?orders=A9AF9,LJUHG[&date=2026-11-09][&fee=0][&dry=1]
sheetSyncRouter.get('/add-private', async (req, res) => {
  try {
    const ids = String(req.query.orders || '').split(/[\s,]+/).map((x) => x.replace(/^#/, '').trim()).filter(Boolean);
    if (!ids.length) return res.status(400).json({ error: 'add ?orders=ID1,ID2' });
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || '')) ? String(req.query.date) : cairoToday();
    const dry = req.query.dry === '1';
    const priceTable = await readPriceTable();
    const out = { date, added: [], skipped: [] };
    const sales = [];
    for (const id of ids) {
      try {
        const order = await getOrder(id);
        const c = privateSale(order, priceTable, date, req.query.fee);
        if (c.action === 'sale') sales.push(c); else out.skipped.push({ id, reason: c.reason, description: c.description });
      } catch (e) { out.skipped.push({ id, reason: e.message }); }
    }
    let tabs = await sheets.getTabs(SHEET_ID);
    const known = new Set();
    for (const t of monthTabsOf(tabs)) for (const x of await existingIds(t.tab.title, 'Q')) known.add(x);
    const fresh = sales.filter((s) => { if (known.has(s.id)) { out.skipped.push({ id: s.id, reason: 'موجود في الشيت قبل كده' }); return false; } return true; });
    if (fresh.length && !dry) {
      let tab = findMonthTab(tabs, monthKey(date));
      if (!tab) { tab = await createMonthTab(tabs, monthKey(date)); tabs = await sheets.getTabs(SHEET_ID); }
      await appendSales(tab, tab.sheetId, fresh);
      const state = loadState();
      for (const s of fresh) state.processed[s.id] = { action: 'sale', at: new Date().toISOString(), private: true };
      saveState(state);
    }
    out.added = fresh.map((s) => ({ id: s.id, name: s.name, amount: s.amount, brand: s.brand, note: s.note }));
    out.dryRun = dry;
    res.json(out);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

sheetSyncRouter.get('/bosta-probe', async (req, res) => {
  const out = { listing: await probeListing() };
  if (req.query.tracking) {
    try {
      const st = await getDeliveryState(String(req.query.tracking));
      out.singleRead = { value: st?.value, fieldShape: deliveryShape(st?.raw) };
    } catch (e) {
      out.singleRead = { error: e.message };
    }
  }
  res.json(out);
});
