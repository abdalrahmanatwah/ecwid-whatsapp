import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carrierFromLine, shippedParams } from '../src/shipped_msgs.js';

test('carrier from ship note line', () => {
  assert.equal(carrierFromLine('🚚 اتشحن مع: بوسطة · 123'), 'بوسطة');
  assert.equal(carrierFromLine('🚚 اتشحن مع: QP · 456'), 'QP Express');
  assert.equal(carrierFromLine('🚚 اتشحن مع: مندوب خاص'), null);
});

test('message params', () => {
  const p = shippedParams({ shippingPerson: { name: 'Ahmed Ali' }, total: 3000, items: [{ name: 'Shoe - 499K Sneakers', quantity: 1, selectedOptions: [{ value: '42' }] }] }, 'بوسطة');
  assert.deepEqual(p, ['Ahmed', 'Shoe (مقاس 42)', '3,000 جنيه', 'بوسطة']);
});
