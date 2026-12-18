import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readRequestIdFromSearch, resolveRequestFocus, searchWithoutRequest } from '../src/utils/leaveDeepLink.js';

test('reads the request id the Telegram button carries', () => {
  assert.equal(readRequestIdFromSearch('?view=leave&request=b1c2'), 'b1c2');
  assert.equal(readRequestIdFromSearch('?view=leave'), null);
  assert.equal(readRequestIdFromSearch(''), null);
});

test('drops only the request id from the address once it has been shown', () => {
  assert.equal(searchWithoutRequest('?view=leave&request=b1c2'), '?view=leave');
  assert.equal(searchWithoutRequest('?request=b1c2'), '');
});

const requests = [
  { id: 'p1', status: 'pending', employee_name: 'A' },
  { id: 'd1', status: 'approved', employee_name: 'B' },
  { id: 42, status: 'pending', employee_name: 'C' },
];

test('a pending request is shown', () => {
  assert.deepEqual(resolveRequestFocus(requests, 'p1', { onlyPending: true }).state, 'show');
  assert.equal(resolveRequestFocus(requests, '42', { onlyPending: true }).request.employee_name, 'C');
});

// The director's list holds only pending requests; one already decided would
// simply be missing from it, so say so instead.
test('a request already decided is reported for the director', () => {
  const r = resolveRequestFocus(requests, 'd1', { onlyPending: true });
  assert.equal(r.state, 'decided');
  assert.equal(r.request.status, 'approved');
  assert.equal(resolveRequestFocus(requests, 'd1', { onlyPending: false }).state, 'show');
});

test('nothing loaded yet means wait; loaded and absent means missing', () => {
  assert.equal(resolveRequestFocus([], 'p1', { onlyPending: true }).state, 'waiting');
  assert.equal(resolveRequestFocus(requests, 'zzz', { onlyPending: true }).state, 'missing');
  assert.equal(resolveRequestFocus(requests, null, { onlyPending: true }).state, 'none');
});
