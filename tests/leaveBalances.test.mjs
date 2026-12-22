import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_QUOTA, leaveField, parseQuotas, quotaFor, withEmployeeQuota, withQuotaForAll, mergeRequests, remainingBalances } from '../src/utils/leaveBalances.js';

const people = [{ id: 1, name: 'นางสาว หนึ่ง ทดสอบ' }, { id: 2, name: 'นาย สอง ทดสอบ' }];
const leave = (id, employee_name, leave_type, days, start_date, status = 'approved') => ({ id, employee_id: null, employee_name, leave_type, days, start_date, status });
const none = parseQuotas(null);

test('approved leave is taken off, whatever way the name was typed', () => {
  const requests = [leave(1, 'นางสาวหนึ่ง ทดสอบ', 'ลาป่วย', 2, '2026-12-01'), leave(2, 'นางสาว หนึ่ง ทดสอบ (10/11/68)', 'ลาป่วย (ครึ่งวันเช้า)', 0.5, '2026-12-08'), leave(3, 'หนึ่ง ทดสอบ', 'ลาพักผ่อน', 1, '2026-12-09')];
  const { 1: one, 2: two } = remainingBalances({ employees: people, requests, quotas: none, fiscalYear: 2570 });
  assert.deepEqual(one, { ...DEFAULT_QUOTA, sick: 27.5, vacation: 29 });
  assert.deepEqual(two, DEFAULT_QUOTA);
});

test('pending, rejected and cancelled requests, and other fiscal years, do not count', () => {
  const requests = [leave(1, 'หนึ่ง ทดสอบ', 'ลาป่วย', 1, '2026-12-01', 'pending'), leave(2, 'หนึ่ง ทดสอบ', 'ลาป่วย', 1, '2026-12-01', 'cancelled'), leave(3, 'หนึ่ง ทดสอบ', 'ลาป่วย', 1, '2026-09-30')];
  assert.equal(remainingBalances({ employees: people, requests, quotas: none, fiscalYear: 2570 })[1].sick, 30);
  assert.equal(remainingBalances({ employees: people, requests, quotas: none, fiscalYear: 2569 })[1].sick, 29);
});

test('going over the quota shows as a negative number rather than hiding it', () => {
  const requests = [leave(1, 'หนึ่ง ทดสอบ', 'ลาป่วย', 32, '2026-11-01')];
  assert.equal(remainingBalances({ employees: people, requests, quotas: none, fiscalYear: 2570 })[1].sick, -2);
});

test('an unknown leave type is not charged to sick leave', () => {
  assert.equal(leaveField('ลาไปต่างประเทศ'), null);
  assert.equal(leaveField('ลาอุปสมบท'), 'ordination');
  assert.equal(leaveField('sick'), 'sick');
});

test('the newest copy of a request wins, so approving or cancelling shows at once', () => {
  const older = [leave(1, 'หนึ่ง ทดสอบ', 'ลาป่วย', 1, '2026-12-01')];
  const newer = [leave(1, 'หนึ่ง ทดสอบ', 'ลาป่วย', 1, '2026-12-01', 'cancelled'), leave(2, 'สอง ทดสอบ', 'ลาป่วย', 1, '2026-12-01')];
  assert.deepEqual(mergeRequests(older, newer).map(r => [r.id, r.status]), [[1, 'cancelled'], [2, 'approved']]);
});

test('quotas: one person, everybody, and unreadable data', () => {
  let q = withEmployeeQuota(none, 2, { ...DEFAULT_QUOTA, vacation: 15 });
  assert.equal(quotaFor(q, 2).vacation, 15);
  assert.equal(quotaFor(q, 1).vacation, 30);
  q = withQuotaForAll({ ...DEFAULT_QUOTA, vacation: 10 });
  assert.equal(quotaFor(q, 2).vacation, 10);
  assert.throws(() => parseQuotas('{broken'));
});
