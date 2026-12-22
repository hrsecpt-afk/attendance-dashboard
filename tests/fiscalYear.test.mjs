import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fiscalYearOf, currentFiscalYear, fiscalYearOptions, fiscalYearStart, fiscalMonthIndex } from '../src/utils/fiscalYear.js';

test('the Thai fiscal year starts on 1 October', () => {
  assert.equal(fiscalYearOf('2026-09-30'), 2569);
  assert.equal(fiscalYearOf('2026-10-01'), 2570);
  assert.equal(fiscalYearOf('2027-01-15'), 2570);
  assert.equal(fiscalYearOf(''), null);
  assert.equal(fiscalYearStart(2570), '2026-10-01');
});

test('today decides the year shown first, as the string the year picker uses', () => {
  assert.equal(currentFiscalYear(new Date(2026, 8, 30)), '2569');
  assert.equal(currentFiscalYear(new Date(2026, 11, 22)), '2570');
});

test('the picker always reaches the current year', () => {
  assert.deepEqual(fiscalYearOptions(new Date(2026, 11, 22)), ['2568', '2569', '2570']);
  assert.equal(fiscalYearOptions(new Date(2028, 0, 1)).at(-1), '2571');
});

test('months are counted from October', () => {
  assert.equal(fiscalMonthIndex(new Date(2026, 9, 1)), 0);
  assert.equal(fiscalMonthIndex(new Date(2026, 11, 22)), 2);
  assert.equal(fiscalMonthIndex(new Date(2027, 8, 1)), 11);
});
