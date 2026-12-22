import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanLeaveReason, lastLeaveTag, lastLeaveOf } from '../src/utils/leaveReason.js';

const last = { type: 'ป่วย', start: '2026-12-01', end: '2026-12-02', days: 1.5 };

test('the previous leave survives being stored in the reason, unseen', () => {
  const reason = `ปวดหัว [EMAIL:a@b.co] ${lastLeaveTag(last)} [TOKEN:x1]`;
  assert.deepEqual(lastLeaveOf({ reason }), last);
  assert.equal(cleanLeaveReason(reason), 'ปวดหัว');
});

test('no previous leave, older rows, and the preview with its own fields', () => {
  assert.equal(lastLeaveTag({ type: '' }), '');
  assert.equal(lastLeaveOf({ reason: 'ไข้ [TOKEN:x]' }).type, null);
  assert.equal(lastLeaveOf({ last_leave_type: 'ป่วย', last_leave_days: 2 }).days, 2);
});
