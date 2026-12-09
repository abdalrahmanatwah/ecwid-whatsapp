import { test } from 'node:test';
import assert from 'node:assert/strict';
import { todayTotalsFrom, todayTotalsText } from '../src/today_totals.js';

test('today totals by carrier, returns subtract', () => {
  const rows = [['09/12', 'بوسطة', 'a', '', '0', '2,350', '140', '2,210'], ['09/12', 'QP', 'b', '', '0', '3000', '80', '2920'], ['08/12', 'بوسطة', 'c', '', '0', '9999', '0', '9999'], ['09/12', 'بوسطة', 'ret', '', '0', '-2000', '140', '-2140']];
  const by = todayTotalsFrom(rows, '09/12');
  assert.deepEqual(by['بوسطة'], { n: 1, sales: 350, net: 70 });
  assert.equal(by.QP.n, 1);
  assert.match(todayTotalsText(by), /3,350 ج \(2 أوردر\)/);
});
