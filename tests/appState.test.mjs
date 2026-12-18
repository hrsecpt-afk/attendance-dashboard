import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { makeCloud, installBrowserGlobals } from './helpers.mjs';

installBrowserGlobals();
const { setAppState } = await import('../src/utils/appState.js');

let cloud;
beforeEach(() => { cloud = makeCloud({}); globalThis.fetch = cloud.fetch; });

// When the upsert is refused, setAppState tries a PATCH. A PATCH that matches
// no row succeeds without saving anything, and used to be reported as saved -
// so a director's signature could be "saved" and the leave approved without it.
test('a PATCH that changed nothing is not reported as saved; the row is inserted', async () => {
  cloud.failUpsert = true;
  assert.equal(await setAppState('leave_signature:req-1', 'sig'), true);
  assert.equal(cloud.rows.get('leave_signature:req-1')?.value, 'sig');
});

test('when every write fails, the caller is told', async () => {
  cloud.failUpsert = true;
  cloud.failWritesFor.add('leave_signature:req-1');
  assert.equal(await setAppState('leave_signature:req-1', 'sig'), false);
  assert.equal(cloud.rows.has('leave_signature:req-1'), false);
});

test('an existing row is updated through the PATCH fallback', async () => {
  cloud.rows.set('k', { value: 'old', updated_at: 't0' });
  cloud.failUpsert = true;
  assert.equal(await setAppState('k', 'new'), true);
  assert.equal(cloud.rows.get('k').value, 'new');
});
