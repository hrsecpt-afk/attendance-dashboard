import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LEAVE_TYPES, leaveTypeOf, leaveUnit, countLeaveDays } from '../src/utils/leaveTypes.js';
import { withBuiltInYears } from '../src/utils/holidays.js';
import { leaveTypeToStatus, completeDay } from '../src/utils/dayStatuses.js';
import { DEFAULT_QUOTA, leaveField, remainingBalances, parseQuotas } from '../src/utils/leaveBalances.js';

const holidays = withBuiltInYears([]);
const count = (leaveType, start, end, slot) => countLeaveDays({ leaveType, start, end, holidays, slot });

test('maternity leave and ordination count weekends and holidays, the others do not', () => {
  // 29 Dec 2026 - 4 Jan 2027: 7 days, with a weekend, 31 Dec and 1 Jan
  assert.equal(count('ลาคลอด', '2026-12-29', '2027-01-04'), 7);
  assert.equal(count('ลาอุปสมบท', '2026-12-29', '2027-01-04'), 7);
  ['ลาป่วย', 'ลากิจ', 'ลาพักผ่อน'].forEach(t => assert.equal(count(t, '2026-12-29', '2027-01-04'), 3, t));
  assert.equal(count('ลาคลอด', '2027-01-04', '2027-04-03'), 90);
});

test('half days exist for sick, personal and vacation leave only', () => {
  assert.equal(count('ลากิจ', '2026-12-22', '2026-12-22', 'morning'), 0.5);
  assert.equal(count('ลาคลอด', '2026-12-22', '2026-12-22', 'morning'), 1);
  assert.equal(count('ลาป่วย', '2026-12-22', '2026-12-23', 'morning'), 2);
});

test('missing or reversed dates count nothing', () => {
  assert.equal(count('ลาคลอด', '', '2026-12-22'), 0);
  assert.equal(count('ลาคลอด', '2026-12-22', '2026-12-01'), 0);
});

test('stored spellings are recognised, and units follow the type', () => {
  assert.equal(leaveTypeOf('ลาป่วย (ครึ่งวันเช้า)').field, 'sick');
  assert.equal(leaveTypeOf('sick').name, 'ลาป่วย');
  assert.equal(leaveTypeOf('ลาไปต่างประเทศ'), null);
  assert.equal(leaveUnit('ลาคลอด'), 'วัน');
  assert.equal(leaveUnit('ลากิจ'), 'วันทำการ');
});

test('every type has an entitlement, and approved leave of every type shows in the daily report', () => {
  const people = [{ id: 1, name: 'นาย หนึ่ง ทดสอบ' }];
  const date = '2026-12-22';
  LEAVE_TYPES.forEach(({ name, field }) => {
    assert.ok(DEFAULT_QUOTA[field] > 0, name);
    assert.equal(leaveField(name), field);
    assert.equal(leaveTypeToStatus(name), field);
    const leave = { id: 1, employee_name: people[0].name, leave_type: name, days: 1, start_date: date, end_date: date, status: 'approved' };
    assert.equal(completeDay({ employees: people, saved: { statuses: { 1: 'absent' } }, scans: [], leaves: [leave], date }).entry.statuses[1], field, name);
    assert.equal(remainingBalances({ employees: people, requests: [leave], quotas: parseQuotas(null), fiscalYear: 2570 })[1][field], DEFAULT_QUOTA[field] - 1, name);
  });
});
