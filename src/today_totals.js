// Today's (Cairo) collections from the month tab, by carrier: count, sales, after shipping.
const num = (v) => Number(String(v ?? '').replace(/[,\s]/g, '')) || 0;
export function todayTotalsFrom(rows, day) {
  const by = {};
  for (const r of rows) {
    if (String(r?.[0] || '').trim() !== day) continue;
    const c = String(r[1] || 'أخرى').trim() || 'أخرى';
    const x = (by[c] ||= { n: 0, sales: 0, net: 0 });
    if (num(r[5]) > 0) x.n++;
    x.sales += num(r[5]); x.net += num(r[7]);
  }
  return by;
}
export function todayTotalsText(by) {
  const f = (n) => Math.round(n).toLocaleString('en-US');
  const names = Object.keys(by);
  if (!names.length) return '';
  const all = names.reduce((a, k) => ({ n: a.n + by[k].n, sales: a.sales + by[k].sales, net: a.net + by[k].net }), { n: 0, sales: 0, net: 0 });
  return [`💰 تحصيل النهارده لحد دلوقتي: ${f(all.sales)} ج (${all.n} أوردر) · بعد الشحن ${f(all.net)} ج`,
    ...names.map((k) => `• ${k}: ${f(by[k].sales)} ج (${by[k].n}) · بعد الشحن ${f(by[k].net)}`)].join('\n');
}
