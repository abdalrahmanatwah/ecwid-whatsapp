import test from 'node:test';
import assert from 'node:assert/strict';
import { giftInsoles, withGiftNote } from '../src/gift_offer.js';
import { privateSale } from '../src/sales_rows.js';

test('gift only from 4500 and from the start date', () => {
  assert.equal(giftInsoles(4499, '2026-12-20'), 0);
  assert.equal(giftInsoles(4500, '2026-12-20'), 2);
  assert.equal(giftInsoles(6800, '2026-12-05'), 0);
});

test('gift note added once', () => {
  const a = withGiftNote('🚚 بوسطة 123');
  assert.match(a, /🚚 بوسطة 123\n🎁 هدية: 2 فرش/);
  assert.equal(withGiftNote(a), null);
});

test('sheet row counts gift insoles cost', () => {
  const order = { id: 1, orderNumber: 1, total: 4600, items: [{ name: 'Asics COURT FF 3 Mako Blue/White', quantity: 1, selectedOptions: [{ name: 'Size', value: '44' }] }] };
  const s = privateSale(order, [], '2026-12-21', 250);
  assert.equal(s.action, 'sale');
  assert.equal(s.insoles, 2);
  assert.match(s.note, /هدية 2 فرش/);
  const old = privateSale({ ...order, total: 3800 }, [], '2026-12-21', 250);
  assert.equal(old.insoles, 0);
});

import { parseDate, allocate } from '../src/purchases.js';
test('purchase dates typed as =DATE() are read', () => {
  assert.equal(parseDate('=DATE(2026,12,2)'), '2026-12-02');
  const r = allocate([{ row: 25, date: parseDate('=DATE(2026,12,2)'), key: 'ON Cloud', qty: 10 }],
    [{ date: '2026-12-06', name: 'ON Cloud Tilt Remix All Day Trainers - Black', pairs: [0, 0, 0, 1, 0], net: 1873 }]);
  assert.equal(r[25].sold, 1);
});
