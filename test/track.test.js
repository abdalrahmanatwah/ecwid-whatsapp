import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ordersForPhone, statusOf } from '../src/track_core.js';

const o = (id, phone, ful, extra = {}) => ({ id, orderNumber: id, createTimestamp: id, shippingPerson: { name: 'Ahmed Ali', phone }, fulfillmentStatus: ful, paymentStatus: 'AWAITING_PAYMENT', items: [{ name: 'Shoe - 499K Sneakers', quantity: 1, selectedOptions: [{ value: '42' }] }], total: 3000, ...extra });

test('matches phone in any format and hides personal data', () => {
  const list = ordersForPhone([o(2, '+20 100 764 2764', 'SHIPPED', { trackingNumber: '123' }), o(1, '01007642764', 'PROCESSING'), o(3, '01111111111', 'DELIVERED')], '٠١٠٠٧٦٤٢٧٦٤');
  assert.deepEqual(list.map((x) => x.number), ['2', '1']);
  assert.equal(list[0].name, 'Ahmed');
  assert.equal(list[0].items[0].name, 'Shoe');
  assert.deepEqual(list[0].carrier, { name: 'بوسطة', tracking: '123' });
  assert.equal(list[1].carrier, null);
  assert.equal(JSON.stringify(list).includes('01007642764'), false);
});

test('status mapping', () => {
  assert.equal(statusOf({ fulfillmentStatus: 'DELIVERED' }).key, 'delivered');
  assert.equal(statusOf({ fulfillmentStatus: 'PROCESSING', paymentStatus: 'CANCELLED' }).key, 'cancelled');
  assert.equal(statusOf({ fulfillmentStatus: 'AWAITING_PROCESSING' }).key, 'received');
});
