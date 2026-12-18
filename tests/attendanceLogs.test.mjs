import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildAttendanceLogRows } from '../src/utils/attendanceLogs.js';

const employees = [
  { id: 124, name: 'นางสาวฤทัยรัตน์ อิสรารักษ์' },
  { id: '1551906f-490b-4307-b630-2d10b7226e45', name: 'นายรหัสเสีย ทดสอบ' },
  { id: 125, name: 'นางสาวอุษณีย์ ศิริเวช' },
];

// The main project's attendance_logs.employee_id is an integer column. One uuid
// in the batch made Postgres reject the whole insert (22P02), after the day's
// rows had already been deleted.
test('rows whose employee id is not a whole number are set aside, by name', () => {
  const { rows, skipped } = buildAttendanceLogRows({
    employees,
    statuses: { 124: 'present', '1551906f-490b-4307-b630-2d10b7226e45': 'late', 125: 'sick' },
    times: { 124: '07:30', 125: '-' },
    date: '2026-12-18',
  });
  assert.deepEqual(rows.map(r => r.employee_id), [124, 125]);
  assert.deepEqual(skipped.map(s => s.name), ['นายรหัสเสีย ทดสอบ']);
});

test('absent people are not logged; times become HH:mm:ss', () => {
  const { rows } = buildAttendanceLogRows({
    employees,
    statuses: { 124: 'present', 125: 'absent' },
    times: { 124: '07:30', 125: '-' },
    date: '2026-12-18',
  });
  assert.deepEqual(rows, [{
    employee_id: 124, employee_name: 'นางสาวฤทัยรัตน์ อิสรารักษ์', work_date: '2026-12-18',
    check_time: '07:30:00', check_type: 'check_in', status: 'present',
  }]);
});

test('a numeric id stored as text is still accepted', () => {
  const { rows, skipped } = buildAttendanceLogRows({
    employees: [{ id: '126', name: 'x' }], statuses: { 126: 'present' }, times: {}, date: '2026-12-18',
  });
  assert.equal(rows[0].employee_id, 126);
  assert.equal(skipped.length, 0);
});

test('someone with no status at all counts as absent, as before', () => {
  const { rows } = buildAttendanceLogRows({
    employees, statuses: { 124: 'present' }, times: {}, date: '2026-12-18',
  });
  assert.deepEqual(rows.map(r => r.employee_id), [124]);
});
