import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planAccountRelinks } from '../src/utils/accountLinks.js';

// The roster as it looks after the overwrite in the screenshot.
const ROSTER = [
  { id: 44, name: 'นางสาวฤทัยรัตน์ ป้องบุญจันทร์' },
  { id: 124, name: 'นางสาว สุทธิดา ทับวิเศษ' },
  { id: 126, name: 'นางสาว นางสาวฤทัยรัตน์ อิสรารักษ์' },
  { id: 130, name: 'นางสาวอุษณีย์ ศิริเวช' },
];
const user = (id, username, displayName, employeeId) => ({ id, username, displayName, employeeId });

test('moves each wrongly linked account to the one employee with its full name', () => {
  const users = [
    user(1, 'user_124_2', 'นางสาวฤทัยรัตน์ อิสรารักษ์', '124'),
    user(2, 'user_126', 'นางสาวอุษณีย์ ศิริเวช', '126'),
  ];
  const { relinks } = planAccountRelinks(users, ROSTER);
  assert.deepEqual(relinks.map(r => [r.username, r.fromEmployeeId, r.toEmployeeId]), [
    ['user_124_2', '124', '126'], // 126 is freed: user_126 is itself moving away
    ['user_126', '126', '130'],
  ]);
});

test('a shared first name is not a match: the surname has to agree too', () => {
  const users = [user(1, 'user_9', 'นางสาวฤทัยรัตน์ ป้องบุญจันทร์', '126')];
  const { relinks } = planAccountRelinks(users, ROSTER);
  assert.deepEqual(relinks.map(r => r.toEmployeeId), ['44']);
});

test('two employees with the same full name: leave it to the admin', () => {
  const roster = [...ROSTER, { id: 131, name: 'นางสาวอุษณีย์ ศิริเวช' }];
  const { relinks, unresolved } = planAccountRelinks([user(2, 'user_126', 'นางสาวอุษณีย์ ศิริเวช', '126')], roster);
  assert.equal(relinks.length, 0);
  assert.match(unresolved[0].reason, /มากกว่า 1/);
});

test('never takes an employee from an account that is linked correctly', () => {
  const users = [
    user(1, 'user_44', 'นางสาวฤทัยรัตน์ ป้องบุญจันทร์', '44'),        // correct
    user(2, 'user_x', 'ฤทัยรัตน์ ป้องบุญจันทร์', '124'),              // wrong, same person
  ];
  const { relinks, unresolved } = planAccountRelinks(users, ROSTER);
  assert.equal(relinks.length, 0);
  assert.match(unresolved[0].reason, /ผูกกับบัญชีอื่น/);
});

test('two wrong accounts wanting the same employee: neither is moved', () => {
  const users = [
    user(1, 'a', 'นางสาวอุษณีย์ ศิริเวช', '124'),
    user(2, 'b', 'นางสาวอุษณีย์ ศิริเวช', '126'),
  ];
  const { relinks, unresolved } = planAccountRelinks(users, ROSTER);
  assert.equal(relinks.length, 0);
  assert.deepEqual(unresolved.map(u => u.userId).sort(), [1, 2]);
});

test('an account whose employee is gone from the roster is relinked by name', () => {
  const { relinks } = planAccountRelinks([user(2, 'user_126', 'นางสาวอุษณีย์ ศิริเวช', '999')], ROSTER);
  assert.deepEqual(relinks.map(r => [r.fromEmployeeId, r.toEmployeeId]), [['999', '130']]);
});

test('correct, unlinked and name-less accounts are left alone', () => {
  const users = [
    user(1, 'ok', 'นางสาวอุษณีย์ ศิริเวช', '130'),
    user(2, 'admin', 'Admin', null),
    user(3, 'blank', '', '124'),
  ];
  const { relinks, unresolved } = planAccountRelinks(users, ROSTER);
  assert.equal(relinks.length, 0);
  assert.equal(unresolved.length, 0);
});

test('no employee with that name is reported, not guessed', () => {
  const { relinks, unresolved } = planAccountRelinks([user(5, 'user_5', 'นายไม่มี ในรายชื่อ', '124')], ROSTER);
  assert.equal(relinks.length, 0);
  assert.match(unresolved[0].reason, /ไม่พบ/);
});
