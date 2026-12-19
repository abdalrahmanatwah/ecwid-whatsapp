// Stock bought up front (not consignment): did the money come back yet?
//
// The "المشتريات" tab holds one row per purchase line: date, model name,
// wholesale price per pair, pairs bought. Each sync counts the pairs of that
// model sold since the purchase date (from the month tabs) and writes the
// count; the tab's formulas turn it into money recovered and stock left.
//
// Sales are matched to purchases first-in-first-out: a sale counts against the
// oldest purchase of that model, dated on or before the sale, that still has
// pairs left. Sales beyond what was bought are left alone (consignment stock).

export const PURCHASES_TAB = 'المشتريات';
export const FIRST_ROW = 5;

// Lower-case, letters and digits only, so "Hyper Boost" matches "HYPERBOOST".
export const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9؀-ۿ]/g, '');

// Sheets date serial ↔ "YYYY-MM-DD".
const EPOCH = Date.UTC(1899, 11, 30);
export const serialToDate = (n) => new Date(EPOCH + Math.round(Number(n)) * 86400000).toISOString().slice(0, 10);

// A purchase date as typed: a sheet date (serial), "1/11", "1/11/2026", "2026-11-01".
export function parseDate(v, year = new Date().getUTCFullYear()) {
  if (typeof v === 'number' && v > 30000) return serialToDate(v);
  const s = String(v || '').trim();
  // A date typed as a formula: =DATE(2026,12,2)
  let f = s.match(/^=\s*DATE\(\s*(\d{4})\s*[,;]\s*(\d{1,2})\s*[,;]\s*(\d{1,2})\s*\)$/i);
  if (f) return `${f[1]}-${f[2].padStart(2, '0')}-${f[3].padStart(2, '0')}`;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/);
  if (m) {
    const y = m[3] ? (m[3].length === 2 ? `20${m[3]}` : m[3]) : String(year);
    return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  return null;
}

// Pairs of `key` in one sales row. `pairs` = the row's brand pair counts (L..P).
// The key may list other spellings separated by "|" (e.g. "Reebok Float | rebook"),
// and a model + colour joined by "&" (e.g. "Hyperboost & Brown"): every part must
// appear in the row, in any order.
// Insoles aren't in the shoe name: a purchase keyed "فرش" / "فرش طبي" / "insole"
// counts the row's insole column instead.
export const isInsoleKey = (key) => /^(فرش(طبي)?|insoles?)$/.test(norm(key));

export function unitsInRow(name, key, pairs = [], insoles = 0) {
  if (isInsoleKey(key)) return Math.max(0, Number(insoles) || 0);
  const alts = String(key || '').split('|').map((a) => a.trim()).filter(Boolean);
  if (alts.length > 1) return Math.max(0, ...alts.map((a) => unitsInRow(name, a, pairs, insoles)));
  const n = norm(name);
  const parts = String(key || '').split('&').map(norm).filter(Boolean);
  if (!parts.length || parts.some((k) => !n.includes(k))) return 0;
  const occ = Math.min(...parts.map((k) => n.split(k).length - 1));
  const brands = pairs.map(Number).filter((x) => x > 0);
  // A single item with several pairs (e.g. "Hyperboost 42/43" counted as 2) →
  // trust the pair count; a row listing several items counts mentions only.
  const severalItems = /\+|\/\/|&&/.test(String(name));
  return !severalItems && brands.length === 1 ? Math.max(occ, brands[0]) : occ;
}

// purchases: [{ row, date, key, qty }]; sales: [{ date, name, pairs, net }]
// (net = what the carrier paid out for the whole row, after shipping)
// → { [row]: { sold, last, units: [{ date, revenue }] } }
export function allocate(purchases, sales) {
  const out = {};
  const open = purchases
    .filter((p) => p.date && norm(p.key) && p.qty > 0)
    // A hand count (P) with a "counted on" date (W): the row starts that day
    // with qty - count pairs left, and only sales after it are matched.
    .map((p) => {
      const counted = p.countedOn && p.manual != null;
      return { ...p, counted, k: String(p.key).toLowerCase().replace(/\s+/g, ''), left: counted ? Math.max(0, p.qty - p.manual) : p.qty };
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.row - b.row);
  for (const p of purchases) out[p.row] = { sold: 0, last: null, units: [], base: 0 };
  for (const p of open) if (p.counted) { out[p.row].sold = p.manual; out[p.row].base = p.manual; }
  const keys = [...new Set(open.map((p) => p.k))];
  for (const s of [...sales].sort((a, b) => a.date.localeCompare(b.date))) {
    const rowPairs = Math.max(1, (s.pairs || []).map(Number).filter((x) => x > 0).reduce((a, b) => a + b, 0));
    // Each model named on the row; its pairs go to that model's oldest open purchase(s).
    for (const k of keys) {
      const key = open.find((p) => p.k === k).key;
      let units = unitsInRow(s.name, key, s.pairs, s.insoles);
      // The row's money is split evenly over its pairs (insoles: the price
      // they add to the order, 350 for one, 600 for two).
      const perPair = isInsoleKey(key)
        ? (units ? (units >= 2 ? 300 : 350) : 0)
        : (Number(s.net) || 0) / Math.max(rowPairs, units);
      for (const p of open) {
        if (!units) break;
        if (p.k !== k || p.date > s.date || !p.left) continue;
        if (p.counted && s.date <= p.countedOn) continue;
        const take = Math.min(units, p.left);
        p.left -= take;
        units -= take;
        out[p.row].sold += take;
        out[p.row].last = s.date;
        for (let i = 0; i < take; i++) out[p.row].units.push({ date: s.date, revenue: perPair });
      }
    }
  }
  return out;
}

// When the owner counted the pairs sold by hand, bring the matched sales in
// line with it: drop the latest ones if there are fewer, or add the missing
// pairs at the average money per matched pair (dated at the last known sale)
// if there are more.
export function adjustUnits(units, manual, today) {
  if (manual == null || manual === units.length) return units;
  const sorted = [...units].sort((a, b) => a.date.localeCompare(b.date));
  if (manual < sorted.length) return sorted.slice(0, Math.max(0, manual));
  const avg = sorted.length ? sorted.reduce((a, u) => a + u.revenue, 0) / sorted.length : 0;
  const date = sorted.length ? sorted[sorted.length - 1].date : today;
  return [...sorted, ...Array.from({ length: manual - sorted.length }, () => ({ date, revenue: avg, estimated: true }))];
}

// "YYYY-MM-DD" + n months (day clamped to the month's length).
export function addMonths(date, n) {
  const [y, m, d] = date.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d, last))).toISOString().slice(0, 10);
}
const dayBefore = (date) => new Date(Date.parse(date + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);

// Cash view of one purchase: everything collected first pays back the invoice,
// whatever comes in after that is profit. Reported in cycles of `months`
// months from the purchase date, up to today.
// → { collected, paidBackOn, cycles: [{ n, from, to, sold, collected, cum, recovered, left, profit }] }
export function cashCycles(purchase, units, today, months = 2) {
  const cost = purchase.price * purchase.qty;
  const sorted = [...units].sort((a, b) => a.date.localeCompare(b.date));
  let cum = 0;
  let paidBackOn = null;
  for (const u of sorted) {
    cum += u.revenue;
    if (!paidBackOn && cum >= cost - 0.5) paidBackOn = u.date;
  }
  const cycles = [];
  let running = 0;
  for (let n = 0; ; n++) {
    const from = addMonths(purchase.date, n * months);
    if (from > today && n > 0) break;
    const to = dayBefore(addMonths(purchase.date, (n + 1) * months));
    const inside = sorted.filter((u) => u.date >= from && u.date <= to);
    const got = inside.reduce((a, u) => a + u.revenue, 0);
    running += got;
    cycles.push({
      n: n + 1, from, to, sold: inside.length, collected: Math.round(got), cum: Math.round(running),
      recovered: Math.round(Math.min(running, cost)), left: Math.round(Math.max(0, cost - running)), profit: Math.round(Math.max(0, running - cost)),
    });
    if (n > 60) break;
  }
  return { collected: Math.round(cum), paidBackOn, cycles };
}

export const CYCLES_TAB = 'دورات المشتريات';
export const CYCLE_MONTHS = 2;
export const CYCLE_HEADERS = ['الموديل', 'تاريخ الشراء', 'الدورة', 'من', 'إلى', 'اتباع في الدورة', 'اتحصّل في الدورة', 'اتحصّل لحد آخر الدورة', 'رجع من الفاتورة', 'فاضل من الفاتورة', 'مكسب بعد ما الفاتورة رجعت'];

export const HEADERS = [
  'تاريخ الشراء', 'الموديل (زي ما بيتكتب في الأوردر)', 'سعر القطعة جملة', 'العدد', 'إجمالي الفاتورة',
  'اتباع منه (تلقائي)', 'جملة اللي اتباع', 'فاضل في المخزن', 'قيمة المخزون (جملة)', 'نسبة اللي رجع من الفاتورة', 'آخر بيعة',
  'اتحصّل من البيع (بعد الشحن)', 'فاضل من الفاتورة', 'مكسب بعد ما الفاتورة رجعت', 'الفاتورة رجعت يوم',
];

// Formulas for purchase row r (columns E, G, H, I, J, M, N).
// Q = pairs sold off cheap (تصفية), R = price per pair, S = date: they leave
// the stock, and their money counts toward paying back the invoice.
export const rowFormulas = (r) => ({
  E: `=IF(D${r}="","",C${r}*D${r})`,
  G: `=IF(D${r}="","",MIN(N(F${r}),D${r})*C${r})`,
  H: `=IF(D${r}="","",MAX(0,D${r}-N(F${r})-N(Q${r})))`,
  I: `=IF(D${r}="","",H${r}*C${r})`,
  J: `=IF(N(E${r})=0,"",MIN(N(L${r})+N(Q${r})*N(R${r}),E${r})/E${r})`,
  M: `=IF(D${r}="","",MAX(0,E${r}-N(L${r})-N(Q${r})*N(R${r})))`,
  N: `=IF(D${r}="","",MAX(0,N(L${r})+N(Q${r})*N(R${r})-E${r}))`,
});

// How fast a purchase sells, and what to do about it.
// perMonth = pairs sold per 30 days since the purchase date.
//   أقل من 4 أسابيع      → "لسه بدري"
//   خلص كله              → "خلص — زوّد الكمية"
//   4+ أزواج في الشهر    → "زوّد"
//   2–4 في الشهر         → "ماشي"
//   أقل من 2، وعدّى شهرين وفاضل أكتر من 3 → "وقّف وصفّي"
//   أقل من 2             → "وقّف"
export const SPEED_HEADERS = ['أزواج في الشهر (سرعة البيع)', 'القرار', 'الترتيب (الأسرع = 1)'];
export function speed({ date, qty, sold, cleared = 0 }, today) {
  if (!date || !qty) return null;
  const age = Math.max(0, Math.round((Date.parse(today) - Date.parse(date)) / 86400000));
  const perMonth = Math.round((sold / Math.max(age, 7)) * 30 * 10) / 10;
  const left = Math.max(0, qty - sold - cleared);
  let verdict;
  if (!left) verdict = 'خلص — زوّد الكمية';
  else if (age < 28) verdict = 'لسه بدري';
  else if (perMonth >= 4) verdict = 'زوّد';
  else if (perMonth >= 2) verdict = 'ماشي';
  else if (age >= 60 && left > 3) verdict = 'وقّف وصفّي';
  else verdict = 'وقّف';
  return { age, perMonth, left, verdict };
}

// Stock sitting too long: purchases older than `days` days with pairs still
// unsold (not counting pairs sold off cheap). Alerted once, then every
// `repeatDays` while it stays that way.
export const STALE_DAYS = Number(process.env.STOCK_STALE_DAYS || 60);
export const STALE_REPEAT_DAYS = Number(process.env.STOCK_STALE_REPEAT_DAYS || 7);
const dayDiff = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);

// items: [{ key, date, qty, price, sold, liquidated, last }]; alerted: { [key|date]: isoDate }
export function staleStock(items, today, alerted = {}, { days = STALE_DAYS, repeatDays = STALE_REPEAT_DAYS } = {}) {
  const out = [];
  for (const it of items) {
    if (!it.date) continue;
    const age = dayDiff(it.date, today);
    const left = Math.max(0, it.qty - (it.sold || 0) - (it.liquidated || 0));
    if (age < days || left <= 0) continue;
    const id = `${it.key}|${it.date}`;
    const last = alerted[id];
    const due = !last || dayDiff(String(last).slice(0, 10), today) >= repeatDays;
    out.push({ id, name: String(it.key).split('|')[0].trim(), date: it.date, age, left, qty: it.qty, value: left * (it.price || 0), last: it.last || null, due });
  }
  return out;
}

export function staleMessage(list) {
  const dm = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
  const lines = list.map((s) => `• ${s.name} — من ${dm(s.date)} (${s.age} يوم) — فاضل ${s.left} من ${s.qty} (قيمتها ${s.value.toLocaleString('en-US')})${s.last ? ` — آخر بيعة ${dm(s.last)}` : ' — مااتباعش منه'}`);
  const total = list.reduce((a, s) => a + s.value, 0);
  return `⏰ بضاعة قاعدة أكتر من شهرين من يوم شراها:\n${lines.join('\n')}\nالإجمالي ${total.toLocaleString('en-US')} جنيه بسعر الجملة — فكّر في عرض أو تصفية. (لو صفّيت، اكتب العدد والسعر والتاريخ في تاب المشتريات)`;
}
