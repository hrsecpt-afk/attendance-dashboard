import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRemoved, addRemoved, dropRemoved, findRemoved, removedNameKeys, idForAddedEmployee } from '../src/utils/removedEmployees.js';

const gone = { id: 9, name: 'นางสาว วรางคณา อาชีวะ' };

test('a removed person is recognised under the scan system spelling', () => {
  const list = addRemoved(parseRemoved(null), gone, '2026-12-22T00:00:00Z');
  assert.ok(removedNameKeys(list).has('วรางคณาอาชีวะ'));
  assert.equal(findRemoved(list, 'นางสาววรางคณา  อาชีวะ').id, 9);
  assert.equal(addRemoved(list, gone, 'later').length, 1, 'removing twice keeps one entry');
  assert.deepEqual(dropRemoved(list, 'วรางคณา อาชีวะ'), []);
});

test('adding somebody back gives them their old id, so their history returns', () => {
  const list = addRemoved([], gone, 'now');
  const users = [{ employeeId: '9', displayName: 'นางสาววรางคณา อาชีวะ' }, { employeeId: '12', displayName: 'x' }];
  assert.equal(idForAddedEmployee({ name: 'วรางคณา อาชีวะ', roster: [{ id: 3 }], users, removed: list }), 9);
  assert.equal(idForAddedEmployee({ name: 'คนใหม่ จริงๆ', roster: [{ id: 3 }], users, removed: list }), 13);
});

test('the old id is not reused once it belongs to somebody else', () => {
  const list = addRemoved([], gone, 'now');
  assert.equal(idForAddedEmployee({ name: gone.name, roster: [{ id: 9, name: 'คนอื่น' }], users: [], removed: list }), 10);
  assert.equal(idForAddedEmployee({ name: gone.name, roster: [{ id: 3 }], users: [{ employeeId: 9, displayName: 'คนอื่น นะ' }], removed: list }), 10);
});

test('an unreadable list is an error, not an empty list', () => {
  assert.throws(() => parseRemoved('{oops'));
  assert.throws(() => parseRemoved('{}'));
});
