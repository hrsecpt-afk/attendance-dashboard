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
  assert.equal(guard.decideRosterLoad({ ok: false, value: null }).source, 'keep');
});

test('a cloud with no roster, or an empty one, may be seeded from scan data', () => {
  assert.equal(guard.decideRosterLoad({ ok: true, value: null }).source, 'seed');
  // An empty list is never a real roster (the app never saves one), so
  // treating it as "use it" would leave the page stuck with nothing to confirm.
  assert.equal(guard.decideRosterLoad({ ok: true, value: '[]' }).source, 'seed');
});

test('a roster is used as read, parsed once', () => {
  const res = guard.decideRosterLoad({ ok: true, value: '[{"id":124}]' });
  assert.equal(res.source, 'cloud');
  assert.deepEqual(res.rows, [{ id: 124 }]);
});

test('an unreadable roster is reported, not rebuilt over', () => {
  assert.equal(guard.decideRosterLoad({ ok: true, value: '[{"id":12' }).source, 'corrupt');
  assert.equal(guard.decideRosterLoad({ ok: true, value: '{"id":1}' }).source, 'corrupt');
});

// Edits made before the roster loaded used to look saved and then vanish, so
// every edit action asks first and tells the admin why it cannot go ahead.
test('roster edits are refused, with a reason, until the roster has loaded', () => {
  assert.match(guard.rosterEditBlockedReason(), /รายชื่อบุคลากร/);
  guard.markRosterConfirmed();
  assert.equal(guard.rosterEditBlockedReason(), '');
});

test('adding someone also waits for the account list, which decides free ids', () => {
  guard.markRosterConfirmed();
  assert.match(guard.rosterEditBlockedReason({ needsUsers: true, usersLoaded: false }), /บัญชีผู้ใช้/);
  assert.equal(guard.rosterEditBlockedReason({ needsUsers: true, usersLoaded: true }), '');
});
