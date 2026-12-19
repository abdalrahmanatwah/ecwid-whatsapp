import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countSold } from '../src/ecwid.js';

test('countSold skips cancelled/returned orders and sums quantities', () => {
  const m = countSold([
    { paymentStatus: 'PAID', fulfillmentStatus: 'DELIVERED', items: [{ productId: 1, quantity: 2 }, { productId: 2 }] },
    { paymentStatus: 'CANCELLED', fulfillmentStatus: 'RETURNED', items: [{ productId: 1, quantity: 5 }] },
    { paymentStatus: 'AWAITING_PAYMENT', fulfillmentStatus: 'WILL_NOT_DELIVER', items: [{ productId: 2 }] },
    { paymentStatus: 'AWAITING_PAYMENT', fulfillmentStatus: 'SHIPPED', items: [{ productId: 2 }] },
  ]);
  assert.deepEqual(m, { 1: 2, 2: 2 });
});

import { countSizes } from '../src/ecwid.js';
test('countSizes counts distinct in-stock sizes', () => {
  assert.equal(countSizes({ combinations: [
    { id: 1, inStock: true, quantity: 2, options: [{ name: 'Size', value: '42' }] },
    { id: 2, inStock: false, quantity: 0, options: [{ name: 'Size', value: '43' }] },
    { id: 3, unlimited: true, options: [{ name: 'Size', value: '44' }] },
  ] }), 2);
  assert.equal(countSizes({ inStock: true }), 1);
});
test('countSizes uses Size option choices when there are no variations', () => {
  assert.equal(countSizes({ inStock: true, options: [{ name: 'Size', choices: [{ text: '41' }, { text: '42' }, { text: '43' }] }, { name: 'Comfort Foam Insoles', choices: [{}, {}] }] }), 3);
  assert.equal(countSizes({ inStock: false, options: [{ name: 'Size', choices: [{}] }] }), 0);
});
