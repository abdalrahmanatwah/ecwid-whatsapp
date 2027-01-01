import test from 'node:test';
import assert from 'node:assert/strict';
import { orderIds } from '../src/ecwid.js';

test('newest first by created time', () => {
  const created = { 1: 100, 2: 300, 3: 200 };
  assert.deepEqual(orderIds([1, 2, 3], 'newest', { created }), [2, 3, 1]);
});
test('bestsellers mode keeps sizes then sales', () => {
  assert.deepEqual(orderIds([1, 2, 3], 'bestsellers', { sizes: { 1: 2, 2: 5, 3: 5 }, sold: { 2: 1, 3: 9 } }), [3, 2, 1]);
});
