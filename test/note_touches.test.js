import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.NOTE_TOUCHES_FILE = '/tmp/note_touches_test.json';
const nt = await import('../src/note_touches.js');
const { pickManualPrivate } = await import('../src/private_delivered.js');

const T = Date.parse('2026-11-30T20:14:00Z');
test('note-only update falls back to the previous update time', () => {
  nt._resetForTests({ 1: { at: T, prev: Date.parse('2026-10-20T10:00:00Z') } });
  const o = { id: 1, updateTimestamp: T / 1000 + 20 };
  assert.equal(nt.effectiveUpdateMs(o), Date.parse('2026-10-20T10:00:00Z'));
  assert.equal(nt.reallyUpdatedSince([o], T - 86400000).length, 0);
});
test('a real change after the note counts', () => {
  nt._resetForTests({ 1: { at: T, prev: 0 } });
  const o = { id: 1, updateTimestamp: T / 1000 + 3600 };
  assert.equal(nt.reallyUpdatedSince([o], T - 86400000).length, 1);
});
test('untouched orders unchanged', () => {
  nt._resetForTests({});
  assert.equal(nt.effectiveUpdateMs({ id: 2, updateTimestamp: 100 }), 100000);
});
test('private pick ignores an old delivered order whose only change is our note', () => {
  nt._resetForTests({ 5: { at: T, prev: Date.parse('2026-10-20T10:00:00Z') } });
  const orders = [{ id: 5, fulfillmentStatus: 'DELIVERED', updateTimestamp: T / 1000 }];
  const { picked } = pickManualPrivate(orders, { start: '2026-11-14', effectiveUpdate: (o) => nt.effectiveUpdateMs(o) });
  assert.equal(picked.length, 0);
});
