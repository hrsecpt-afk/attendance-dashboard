import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildNewLeaveRequestMessage, leaveRequestLink, escapeTelegramHtml } from '../src/utils/telegramMessages.js';

const APP = 'https://hrsecpt-afk.github.io/attendance-dashboard/';
const req = {
  id: 'b1c2', employee_name: 'นางสาวอุษณีย์ ศิริเวช', position: 'ครู', leave_type: 'ลาป่วย',
  start_date: '2026-12-18', end_date: '2026-12-19', days: 2, reason: 'ไข้ <39> & ไอ', phone: '081',
};
const fmt = (d) => `[${d}]`;

test('the message carries a button that opens this request on the public site', () => {
  const { reply_markup } = buildNewLeaveRequestMessage(req, { appUrl: APP, formatDate: fmt });
  const button = reply_markup.inline_keyboard[0][0];
  assert.match(button.text, /เปิดคำขอนี้/);
  assert.equal(button.url, `${APP}?view=leave&request=b1c2`);
});

// Telegram's HTML mode rejects the whole message on a stray "<" or "&", so a
// reason like "ไข้ <39>" used to mean no notification at all.
test('user-typed text is escaped for Telegram HTML', () => {
  const { text } = buildNewLeaveRequestMessage(req, { appUrl: APP, formatDate: fmt });
  assert.match(text, /ไข้ &lt;39&gt; &amp; ไอ/);
  assert.match(text, /<b>ผู้ขอลา:<\/b> นางสาวอุษณีย์ ศิริเวช/);
  assert.match(text, /\[2026-12-18\] ถึง \[2026-12-19\]/);
});

test('without an id the link still opens the leave page', () => {
  assert.equal(leaveRequestLink(APP, undefined), `${APP}?view=leave`);
  assert.equal(leaveRequestLink(APP, 'a b'), `${APP}?view=leave&request=a%20b`);
});

test('escapeTelegramHtml handles empty values', () => {
  assert.equal(escapeTelegramHtml(null), '');
  assert.equal(escapeTelegramHtml('a&b'), 'a&amp;b');
});

test('the reason in Telegram leaves out the stored email and approval code', () => {
  const { text } = buildNewLeaveRequestMessage({ ...req, reason: 'ป่วย [EMAIL:a@b.com] [TOKEN:ut49e]' }, { appUrl: APP, formatDate: fmt });
  assert.match(text, /<b>เหตุผล:<\/b> ป่วย\n/);
  assert.doesNotMatch(text, /EMAIL|TOKEN|a@b\.com/);
});
