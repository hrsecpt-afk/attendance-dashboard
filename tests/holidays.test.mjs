import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeLocalStorage } from './helpers.mjs';
import { BUILT_IN_HOLIDAYS, withBuiltInYears, loadHolidays, countWorkingDays, HOLIDAYS_STORAGE_KEY } from '../src/utils/holidays.js';

const only2025 = BUILT_IN_HOLIDAYS.filter(h => h.date.startsWith('2025'));

test('a saved list that only knows 2025 gets the later years', () => {
  globalThis.localStorage = makeLocalStorage({ [HOLIDAYS_STORAGE_KEY]: JSON.stringify(only2025) });
  const dates = new Set(loadHolidays().map(h => h.date));
  ['2025-12-10', '2026-12-07', '2026-12-10', '2026-12-31', '2027-01-01'].forEach(d => assert.ok(dates.has(d), d));
  assert.equal(JSON.parse(localStorage.getItem(HOLIDAYS_STORAGE_KEY)).length, only2025.length, 'loading saves nothing');
});

test('a year the admin has edited is left as they have it', () => {
  const mine = [...only2025, { date: '2026-05-05', name: 'วันของเรา', type: 'custom' }];
  assert.deepEqual(withBuiltInYears(mine).filter(h => h.date.startsWith('2026')).map(h => h.date), ['2026-05-05']);
});

test('New Year leave counts 3 working days, not 5', () => {
  assert.equal(countWorkingDays('2026-12-29', '2027-01-04', withBuiltInYears([])), 3);
  assert.equal(countWorkingDays('2026-12-10', '2026-12-10', withBuiltInYears([])), 0);
  assert.equal(countWorkingDays('2026-12-22', '2026-12-22', []), 1);
  assert.equal(countWorkingDays('', '2026-12-22', []), 0);
  assert.equal(countWorkingDays('2026-12-23', '2026-12-22', []), 0);
});

test('unreadable storage still gives the built-in list, and no date is listed twice', () => {
  globalThis.localStorage = makeLocalStorage({ [HOLIDAYS_STORAGE_KEY]: '{oops' });
  assert.equal(loadHolidays().length, BUILT_IN_HOLIDAYS.length);
  assert.equal(new Set(BUILT_IN_HOLIDAYS.map(h => h.date)).size, BUILT_IN_HOLIDAYS.length);
});
