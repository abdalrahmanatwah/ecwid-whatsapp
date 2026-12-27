import test from 'node:test';
import assert from 'node:assert/strict';
import { pickPrivateReturns } from '../src/private_delivered.js';
import { returnCost } from '../src/sales_rows.js';

const t = (d) => Date.parse(d + 'T12:00:00+02:00');
test('hand-returned private orders count, carrier/auto ones do not', () => {
  const orders = [
    { id: 1, orderNumber: 1, fulfillmentStatus: 'RETURNED', privateAdminNotes: 'مندوب خاص' },
    { id: 2, orderNumber: 2, fulfillmentStatus: 'RETURNED', privateAdminNotes: '🚚 اتشحن مع: بوسطة · 123' },
    { id: 3, orderNumber: 3, fulfillmentStatus: 'RETURNED' },
    { id: 4, orderNumber: 4, fulfillmentStatus: 'DELIVERED' },
    { id: 5, orderNumber: 5, fulfillmentStatus: 'RETURNED' },
  ];
  const eff = (o) => (o.id === 5 ? t('2026-12-20') : t('2026-12-28'));
  const r = pickPrivateReturns(orders, { start: '2026-12-27', auto: (id) => id === '3', effectiveUpdate: eff });
  assert.deepEqual(r.map((x) => x.id), ['ecwid:1']);
  assert.equal(r[0].date, '2026-12-28');
  assert.equal(returnCost(r[0]), 200);
});
