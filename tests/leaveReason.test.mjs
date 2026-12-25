import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanLeaveReason, lastLeaveTag, lastLeaveOf, leaveTakenTag, leaveTakenOf, ordinationTag, ordinationOf, EMPTY_ORDINATION } from '../src/utils/leaveReason.js';

const last = { type: 'ป่วย', start: '2026-12-01', end: '2026-12-02', days: 1.5 };

test('details survive being stored in the reason, unseen', () => {
  const reason = `ปวดหัว [EMAIL:a@b.co] ${lastLeaveTag(last)} ${leaveTakenTag({ sick: 2.5, personal: 0, maternity: 90 })} [TOKEN:x1]`;
  assert.deepEqual(lastLeaveOf({ reason }), last);
  assert.deepEqual(leaveTakenOf({ reason }), { sick: 2.5, personal: 0, maternity: 90 });
  assert.equal(cleanLeaveReason(reason), 'ปวดหัว');
});

test('older rows have no details', () => {
  assert.equal(lastLeaveTag({ type: '' }), '');
  assert.equal(lastLeaveOf({ reason: 'ไข้ [TOKEN:x]' }).type, null);
  assert.equal(leaveTakenOf({ reason: 'ไข้' }), null);
  assert.equal(ordinationOf({ reason: '' }).temple, '');
  assert.equal(ordinationOf({ reason: '' }).ordainedBefore, '', 'neither box is ticked for them');
});

test('ordination details, with characters that would break the tag', () => {
  const details = { ...EMPTY_ORDINATION, birthDate: '1995-02-03', temple: 'วัด [ใหม่] ก|ข', ordinationDate: '2027-07-10' };
  const reason = `บวชทดแทนคุณ ${ordinationTag(details)}`;
  const read = ordinationOf({ reason });
  assert.equal(read.birthDate, '1995-02-03');
  assert.equal(read.ordinationDate, '2027-07-10');
  assert.equal(read.ordainedBefore, 'no');
  assert.match(read.temple, /^วัด \[ใหม่/);
  assert.equal(cleanLeaveReason(reason), 'บวชทดแทนคุณ');
});
