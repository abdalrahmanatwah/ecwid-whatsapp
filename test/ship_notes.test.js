import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.STORE_FILE = '/tmp/ship_notes_store.json';
const { carrierLine } = await import('../src/ship_notes.js');
const now = Date.parse('2026-11-30T20:00:00Z');
const base = { id: 1, createTimestamp: now / 1000 - 86400, updateTimestamp: now / 1000 - 3600, billingPerson: { phone: '01012345678' } };

test('Bosta tracking wins', () => {
  assert.match(carrierLine({ ...base, fulfillmentStatus: 'SHIPPED', trackingNumber: '1234567890' }, { now }), /بوسطة · 1234567890/);
});
test('QP order on the same phone', () => {
  const qp = [{ serial: '24000001', phone: '+201012345678', order_date: '2026-11-30' }];
  assert.match(carrierLine({ ...base, fulfillmentStatus: 'SHIPPED' }, { qpOrders: qp, now }), /QP · 24000001/);
});
test('hand-marked delivered with no carrier = private', () => {
  assert.match(carrierLine({ ...base, fulfillmentStatus: 'DELIVERED' }, { now }), /مندوب خاص/);
});
test('just shipped, no carrier yet → wait', () => {
  assert.equal(carrierLine({ ...base, fulfillmentStatus: 'SHIPPED' }, { now }), null);
});
test('shipped 12h+ with no carrier → private', () => {
  assert.match(carrierLine({ ...base, fulfillmentStatus: 'SHIPPED', updateTimestamp: now / 1000 - 13 * 3600 }, { now }), /مندوب خاص/);
});
test('not shipped → nothing', () => {
  assert.equal(carrierLine({ ...base, fulfillmentStatus: 'PROCESSING' }, { now }), null);
});
test('older than the saved QP orders → only Bosta is trusted', () => {
  assert.equal(carrierLine({ ...base, fulfillmentStatus: 'DELIVERED' }, { now, qpFrom: '2026-12-15' }), null);
  assert.match(carrierLine({ ...base, fulfillmentStatus: 'DELIVERED', trackingNumber: '99' }, { now, qpFrom: '2026-12-15' }), /بوسطة/);
});
