import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { makeCloud, installBrowserGlobals } from './helpers.mjs';

installBrowserGlobals();
const guard = await import('../src/utils/rosterGuard.js');

let cloud;
beforeEach(() => {
  guard.resetRosterGuardForTests();
  cloud = makeCloud({ employees_data: '[{"id":124,"name":"real roster"}]' });
  globalThis.fetch = cloud.fetch;
});

// The load failed and the screen holds a stand-in roster (bundled file or
// one rebuilt from scan data). Writing that up would replace the real one.
test('refuses to write the roster before it has been loaded from the cloud', async () => {
  assert.equal(await guard.writeRosterToCloud('[{"id":124,"name":"stand-in"}]'), false);
  assert.equal(cloud.writes, 0);
  assert.match(cloud.rows.get('employees_data').value, /real roster/);
});

test('writes once the roster is known to come from the cloud', async () => {
  guard.markRosterConfirmed();
  assert.equal(await guard.writeRosterToCloud('[{"id":124,"name":"edited"}]'), true);
  assert.match(cloud.rows.get('employees_data').value, /edited/);
});

test('a failed read means keep what is on screen, never rebuild from scan data', () => {
  assert.equal(guard.decideRosterLoad({ ok: false, value: null }), 'keep');
});

test('only a cloud that really has no roster may be seeded from scan data', () => {
  assert.equal(guard.decideRosterLoad({ ok: true, value: null }), 'seed');
  assert.equal(guard.decideRosterLoad({ ok: true, value: '[]' }), 'cloud');
});
