import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchOrders } from '../src/qp_ecwid.js';

test('QP delivery never matches an Ecwid order placed after the shipment', () => {
  const qp = { phone: '01007642764', order_date: '2026-12-08' };
  const old = { id: 1, createTimestamp: Date.parse('2026-12-07T10:00:00Z') / 1000, shippingPerson: { phone: '01007642764' }, fulfillmentStatus: 'DELIVERED', paymentStatus: 'PAID' };
  const fresh = { id: 2, createTimestamp: Date.parse('2026-12-11T10:00:00Z') / 1000, shippingPerson: { phone: '01007642764' }, fulfillmentStatus: 'AWAITING_PROCESSING', paymentStatus: 'AWAITING_PAYMENT' };
  const m = matchOrders(qp, [old, fresh]);
  assert.equal(m.orders, undefined);
  assert.deepEqual(m.closed.map((o) => o.id), [1]);
});
