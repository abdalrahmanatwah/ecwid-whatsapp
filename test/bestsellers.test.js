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
