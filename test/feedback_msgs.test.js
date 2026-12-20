import test from 'node:test';
import assert from 'node:assert/strict';
import { pickOrders, feedbackParams } from '../src/feedback_msgs.js';

const DAY = 86_400_000;
const now = Date.UTC(2026, 11, 20);
const o = (id, ageDays, extra = {}) => ({ id, createTimestamp: Math.floor((now - ageDays * DAY) / 1000), fulfillmentStatus: 'DELIVERED', paymentStatus: 'PAID', ...extra });

test('picks delivered orders 60–74 days old, not asked yet', () => {
  const got = pickOrders([o(1, 61), o(2, 30), o(3, 80), o(4, 65, { fulfillmentStatus: 'RETURNED' }), o(5, 62)], { 5: { at: 'x' } }, now);
  assert.deepEqual(got.map((x) => x.id), [1]);
});

test('params: first name + shoes with size', () => {
  const p = feedbackParams({ shippingPerson: { name: 'Ahmed Ali' }, items: [{ name: 'ASICS COURT FF 3 - 499K Sneakers', quantity: 1, selectedOptions: [{ value: '44' }] }], total: 3800 });
  assert.deepEqual(p, ['Ahmed', 'ASICS COURT FF 3 (مقاس 44)']);
});
