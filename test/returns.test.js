import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validate, ownerMessage } from '../src/returns_core.js';

test('validate accepts Arabic digits and cleans input', () => {
  const v = validate({ name: 'أحمد', phone: '٠١٠٠٧٦٤٢٧٦٤', address: 'حلوان شارع 9', order: '#677475603' });
  assert.equal(v.ok, true);
  assert.equal(v.data.phone, '01007642764');
  assert.equal(v.data.order, '677475603');
});

test('validate rejects bad phone and empty fields', () => {
  const v = validate({ name: '', phone: '123', address: '', order: '' });
  assert.deepEqual(v.errors, ['name', 'phone', 'address', 'order']);
});

test('owner message shows refund after fee', () => {
  const m = ownerMessage({ name: 'A', phone: '01000000000', address: 'X', order: '1', lookup: { found: true, phoneMatch: true, total: 3000, items: ['Shoe'] } });
  assert.match(m, /2650/);
  assert.doesNotMatch(m, /⚠️/);
});
