import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dutyTrips, tripTotals, hoursToDays } from '../src/utils/dutyTrips.js';

const employees = [{ id: 1, name: 'นางสาว หนึ่ง ทดสอบ' }];
const trip = (extra) => ({ employee_id: null, employee_name: 'นางสาวหนึ่ง ทดสอบ', duty_date: '2026-12-01', time_out: '14:45', time_in: '16:45', hours: 2, status: 'approved', ...extra });

test('approved and completed trips count, others do not', () => {
  const duties = [trip(), trip({ duty_date: '2026-12-02', status: 'completed' }), trip({ duty_date: '2026-12-03', status: 'pending' }), trip({ duty_date: '2026-12-04', status: 'cancelled' })];
  assert.deepEqual(dutyTrips({ employees, duties }).map(t => [t.employeeId, t.date, t.hours]), [[1, '2026-12-01', 2], [1, '2026-12-02', 2]]);
  assert.equal(hoursToDays(4), 0.5);
});

test('a trip sent twice counts once; two trips on one day are two', () => {
  assert.equal(dutyTrips({ employees, duties: [trip(), trip(), trip({ time_out: '09:00' })] }).length, 2);
});

test('a day already reported as ไปราชการ is not counted again', () => {
  const dailyReports = { '2026-12-01': { statuses: { 1: 'gov' } } };
  assert.equal(dutyTrips({ employees, duties: [trip()], dailyReports }).length, 0);
});

test('totals per person', () => {
  const trips = dutyTrips({ employees, duties: [trip(), trip({ duty_date: '2026-12-02', hours: 1.5 })] });
  assert.deepEqual(tripTotals(trips), { 1: { count: 2, hours: 3.5 } });
});
