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

import { frontpagePlan } from '../src/ecwid.js';
test('front page renumbered newest first, unfeatured left alone', () => {
  const plan = frontpagePlan([{ id: 1, pos: 1, t: 100 }, { id: 2, pos: 2, t: 300 }, { id: 3, pos: -1, t: 999 }, { id: 4, pos: 3, t: 200 }]);
  assert.deepEqual(plan, [{ id: 2, from: 2, to: 1 }, { id: 4, from: 3, to: 2 }, { id: 1, from: 1, to: 3 }]);
});
