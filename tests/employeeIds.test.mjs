import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextEmployeeId } from '../src/utils/employeeIds.js';

test('starts after the highest roster id', () => {
  assert.equal(nextEmployeeId([{ id: 3 }, { id: 7 }], []), 8);
});

// Employee 126 was removed from the roster (deleted, or a stale device wrote an
// older roster back), but user_126 still points at 126. A new hire must not take
// 126, or that login ends up showing somebody else.
test('never reuses an id a login still points at', () => {
  const roster = [{ id: 124 }, { id: 125 }];
  const users = [{ employeeId: '126' }, { employeeId: null }, { employeeId: 'abc' }];
  assert.equal(nextEmployeeId(roster, users), 127);
});

test('ignores non-numeric ids and copes with empty input', () => {
  assert.equal(nextEmployeeId([{ id: 'uuid-x' }], undefined), 1);
  assert.equal(nextEmployeeId([], []), 1);
});
