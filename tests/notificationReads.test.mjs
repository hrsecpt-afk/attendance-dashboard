import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { makeCloud, makeLocalStorage, installBrowserGlobals } from './helpers.mjs';

installBrowserGlobals();
const { loadReads, saveReads } = await import('../src/utils/notificationReads.js');
let cloud;
beforeEach(() => { cloud = makeCloud(); globalThis.fetch = cloud.fetch; globalThis.localStorage = makeLocalStorage(); });

test('what the director reads stays unread for the requester', async () => {
  await saveReads('director', ['leave_167']);
  assert.deepEqual(await loadReads('teacher'), []);
  assert.deepEqual(await loadReads('director'), ['leave_167']);
});

test('reads from two devices add up', async () => {
  await saveReads(5, ['leave_1']);
  globalThis.localStorage = makeLocalStorage(); // another device
  await saveReads(5, ['duty_9']);
  assert.deepEqual((await loadReads(5)).sort(), ['duty_9', 'leave_1']);
});

test('offline: kept on this device, and the cloud list is not replaced', async () => {
  await saveReads(6, ['leave_1']);
  cloud.failReads = true;
  await saveReads(6, ['leave_1', 'leave_2']);
  assert.deepEqual(await loadReads(6), ['leave_1', 'leave_2']);
  cloud.failReads = false;
  assert.equal(JSON.parse(cloud.rows.get('notif_read:6').value).length, 1);
});
