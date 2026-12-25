import { test } from 'node:test';
import assert from 'node:assert/strict';
import { statusesFromScans, leaveTypeToStatus, leavesOnDay, completeDay } from '../src/utils/dayStatuses.js';

const people = [
  { id: 1, name: 'นางสาว หนึ่ง ทดสอบ' }, { id: 2, name: 'นาย สอง ทดสอบ' },
  { id: 3, name: 'นาง สาม ทดสอบ' }, { id: 4, name: 'นาย สี่ ทดสอบ' },
];
const scan = (full_name, status = 'ontime', extra = {}) => ({ check_type: 'check_in', checked_at: '2026-12-22T01:00:00Z', status, location_type: 'inside_school', employees: { id: 'uuid', full_name }, ...extra });
const leave = (employee_name, leave_type, extra = {}) => ({ employee_id: null, employee_name, leave_type, start_date: '2026-12-22', end_date: '2026-12-22', status: 'approved', ...extra });
const day = '2026-12-22';

test('scans become statuses: on time, late, outside school', () => {
  const { statuses } = statusesFromScans(people, [
    scan('หนึ่ง ทดสอบ'), scan('นาย สอง ทดสอบ', 'late'), scan('สาม ทดสอบ', 'ontime', { location_type: 'outside_school' }),
    scan('สี่ ทดสอบ', 'ontime', { check_type: 'check_out' }), scan('คนนอก ไม่มีในรายชื่อ'),
  ]);
  assert.deepEqual(statuses, { 1: 'present', 2: 'late', 3: 'gov' });
});

test('leave types, Thai with a half-day note or the older English keys', () => {
  assert.equal(leaveTypeToStatus('ลาป่วย (ครึ่งวันบ่าย)'), 'sick');
  assert.equal(leaveTypeToStatus('sick'), 'sick');
  assert.equal(leaveTypeToStatus('ลากิจ'), 'personal');
  assert.equal(leaveTypeToStatus('ลาอุปสมบท'), 'ordination');
  assert.equal(leaveTypeToStatus('ลาไปต่างประเทศ'), null);
});

test('leave is found by name when its id belongs to another system, and only for its days', () => {
  const rows = [leave('นาย สอง ทดสอบ', 'ลาป่วย', { employee_id: 'a-scan-system-uuid' }), leave('หนึ่ง ทดสอบ', 'ลากิจ', { start_date: '2026-12-23', end_date: '2026-12-24' })];
  assert.deepEqual([...leavesOnDay(people, rows, day).keys()], ['2']);
});

test('a day saved in the morning picks up later scans and approved leave', () => {
  const saved = { statuses: { 1: 'present', 2: 'absent', 3: 'absent', 4: 'absent' }, times: { 1: '07:30:00', 2: '-' }, signeeDirector: 'x' };
  const r = completeDay({ employees: people, saved, scans: [scan('สอง ทดสอบ', 'late')], leaves: [leave('นาง สาม ทดสอบ', 'ลาป่วย')], date: day });
  assert.deepEqual(r.entry.statuses, { 1: 'present', 2: 'late', 3: 'sick', 4: 'absent' });
  assert.equal(r.entry.signeeDirector, 'x');
  assert.notEqual(r.entry.times[2], '-');
  assert.deepEqual(r.filled.map(f => [f.id, f.from, f.to]), [[2, 'absent', 'late'], [3, 'absent', 'sick']]);
  assert.deepEqual(saved.statuses[2], 'absent', 'the saved copy is not modified');
});

test('a status somebody set is never replaced; a disagreeing leave is reported', () => {
  const saved = { statuses: { 1: 'gov', 2: 'present', 3: 'present', 4: 'sick' } };
  const r = completeDay({ employees: people, saved, scans: [scan('หนึ่ง ทดสอบ', 'late'), scan('สอง ทดสอบ', 'late')], leaves: [leave('สาม ทดสอบ', 'ลาป่วย'), leave('สี่ ทดสอบ', 'ลาป่วย')], date: day });
  assert.deepEqual(r.entry.statuses, saved.statuses);
  assert.equal(r.filled.length, 0);
  assert.deepEqual(r.conflicts.map(c => [c.name, c.leaveType, c.status]), [['นาง สาม ทดสอบ', 'ลาป่วย', 'present']]);
});

test('leave that is only pending does not count', () => {
  const r = completeDay({ employees: people, saved: { statuses: { 1: 'absent' } }, scans: [], leaves: [leave('หนึ่ง ทดสอบ', 'ลาป่วย', { status: 'pending' })], date: day });
  assert.equal(r.entry.statuses[1], 'absent');
});

test('a day nobody saved is built from its scans', () => {
  const r = completeDay({ employees: people, saved: null, scans: [scan('หนึ่ง ทดสอบ'), scan('สอง ทดสอบ', 'late')], leaves: [leave('สาม ทดสอบ', 'ลากิจ')], date: day });
  assert.deepEqual(r.entry.statuses, { 1: 'present', 2: 'late', 3: 'personal', 4: 'absent' });
  assert.equal(r.unsaved, true);
});

// Weekends and holidays have a handful of scans at most. Building those days
// would mark almost everybody absent.
test('a day with few scans and no saved report stays empty', () => {
  assert.equal(completeDay({ employees: people, saved: null, scans: [scan('หนึ่ง ทดสอบ')], leaves: [leave('สาม ทดสอบ', 'ลาป่วย')], date: day }), null);
});

test('someone missing from a saved day (joined later) is not marked absent', () => {
  const r = completeDay({ employees: people, saved: { statuses: { 1: 'present' } }, scans: [], leaves: [], date: day });
  assert.deepEqual(r.entry.statuses, { 1: 'present' });
});
