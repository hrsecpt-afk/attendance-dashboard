import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isOwnRequest, canManageRequest, nameLikePattern } from '../src/utils/requestOwner.js';

const me = { role: 'user', employeeId: '9', displayName: 'นางสาววรางคณา อาชีวะ' };

test('a request is mine by name, since rows are stored without a roster id', () => {
  assert.equal(isOwnRequest({ employee_id: null, employee_name: 'นางสาว วรางคณา อาชีวะ' }, me), true);
  assert.equal(isOwnRequest({ employee_id: null, employee_name: 'นาย อื่น คนอื่น' }, me), false);
});

test('part of a name is not enough, and nothing matches an account without a name', () => {
  assert.equal(isOwnRequest({ employee_name: 'วรางคณา' }, me), false);
  assert.equal(isOwnRequest({ employee_name: '' }, { role: 'user', displayName: '' }), false);
});

test('the roster name counts too, for accounts whose display name was changed', () => {
  assert.equal(isOwnRequest({ employee_name: 'วรางคณา อาชีวะ' }, { role: 'user', employeeId: '9', displayName: 'ครูนก' }, 'นางสาว วรางคณา อาชีวะ'), true);
});

test('teachers manage only their own requests; admin and director manage all', () => {
  const other = { employee_name: 'นาย อื่น คนอื่น' };
  assert.equal(canManageRequest(other, me), false);
  assert.equal(canManageRequest(other, { role: 'admin' }), true);
  assert.equal(canManageRequest(other, { role: 'director' }), true);
  assert.equal(canManageRequest(other, null), false);
});

test('the search pattern covers the ways a name has been typed', () => {
  const like = (pattern, text) => new RegExp(`^${pattern.split('*').join('.*')}$`).test(text);
  const p = nameLikePattern('นาย ณัฐิวุฒิ พลนาคู');
  ['นาย ณัฐิวุฒิ พลนาคู', 'นายณัฐิวุฒิ พลนาคู', 'นายณัฐิวุฒิ พลนาคู (10/11/68)'].forEach(n => assert.ok(like(p, n), n));
  assert.ok(!like(p, 'นาย ณัฐิวุฒิ คนอื่น'));
  assert.equal(nameLikePattern('นางสาว นางสาวฤทัยรัตน์ อิสรารักษ์'), '*ฤทัยรัตน์*อิสรารักษ์*');
  assert.equal(nameLikePattern(''), '');
});
