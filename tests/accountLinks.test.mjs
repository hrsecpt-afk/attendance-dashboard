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

// What the live data actually looks like: auto-enrolment gave some people a
// second or third login, and the extra ones point at other people's ids. The
// person's correct login is a different account with the same name, so the
// extra login may share that employee - it is the same person.
test('extra logins of a person who already has a correct one join that employee', () => {
  const roster = [
    { id: 124, name: 'นางสาว สุทธิดา ทับวิเศษ' },
    { id: 125, name: 'นางสาว อุษณีย์ ศิริเวช' },
    { id: 126, name: 'นางสาว นางสาวฤทัยรัตน์ อิสรารักษ์' },
  ];
  const users = [
    user(1, 'user_125', 'นางสาวอุษณีย์ ศิริเวช', '125'),        // correct
    user(2, 'user_123', 'นางสาวอุษณีย์ ศิริเวช', '123'),        // extra, dangling
    user(3, 'user_126', 'นางสาวอุษณีย์ ศิริเวช', '126'),        // extra, on ฤทัยรัตน์
    user(4, 'user_124_2', 'นางสาวฤทัยรัตน์ อิสรารักษ์', '124'), // on สุทธิดา
  ];
  const { relinks, unresolved } = planAccountRelinks(users, roster);
  assert.deepEqual(relinks.map(r => [r.username, r.toEmployeeId]), [
    ['user_123', '125'],
    ['user_126', '125'],
    ['user_124_2', '126'], // freed because user_126 moves away
  ]);
  assert.equal(unresolved.length, 0);
});

test('an employee held by a different person who is not moving is never taken', () => {
  const users = [
    user(1, 'stuck', 'นายไม่มี ในรายชื่อ', '126'),                // wrong, cannot move
    user(2, 'user_124_2', 'นางสาวฤทัยรัตน์ อิสรารักษ์', '124'),
  ];
  const { relinks, unresolved } = planAccountRelinks(users, ROSTER);
  assert.equal(relinks.length, 0);
  assert.deepEqual(unresolved.map(u => u.username).sort(), ['stuck', 'user_124_2']);
});

test('two extra logins of the same person both move to that person', () => {
  const users = [
    user(1, 'a', 'นางสาวอุษณีย์ ศิริเวช', '124'),
    user(2, 'b', 'นางสาวอุษณีย์ ศิริเวช', '126'),
  ];
  const { relinks, unresolved } = planAccountRelinks(users, ROSTER);
  assert.deepEqual(relinks.map(r => [r.userId, r.toEmployeeId]), [[1, '130'], [2, '130']]);
  assert.equal(unresolved.length, 0);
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
