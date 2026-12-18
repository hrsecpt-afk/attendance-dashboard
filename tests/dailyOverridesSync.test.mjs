import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { makeCloud, makeLocalStorage, installBrowserGlobals } from './helpers.mjs';

installBrowserGlobals();
const { pushDailyOverrides, applyDailyChanges, mergePendingIntoCloud, OVERRIDES_KEY } =
  await import('../src/utils/dailyOverridesSync.js');

const day = (status) => ({ statuses: { 1: status }, times: { 1: '07:30:00' } });
const localOf = (ls) => JSON.parse(ls.getItem(OVERRIDES_KEY) || '{}');
const cloudOf = (cloud) => JSON.parse(cloud.rows.get('daily_overrides')?.value || '{}');

let cloud;
beforeEach(() => {
  cloud = makeCloud({ daily_overrides: '{}' });
  globalThis.fetch = cloud.fetch;
});

// Device A saves 8 Dec. Device B opened the page before that and never saw it.
// When B saves 9 Dec, 8 Dec must still be in the cloud afterwards.
test('a save from a device with a stale copy keeps days saved elsewhere', async () => {
  const deviceA = makeLocalStorage();
  const deviceB = makeLocalStorage();

  globalThis.localStorage = deviceA;
  deviceA.setItem(OVERRIDES_KEY, JSON.stringify({ '2026-12-08': day('late') }));
  assert.equal((await pushDailyOverrides(['2026-12-08'])).ok, true);

  globalThis.localStorage = deviceB;
  deviceB.setItem(OVERRIDES_KEY, JSON.stringify({ '2026-12-09': day('sick') }));
  assert.equal((await pushDailyOverrides(['2026-12-09'])).ok, true);

  assert.deepEqual(Object.keys(cloudOf(cloud)).sort(), ['2026-12-08', '2026-12-09']);
  // B now also holds A's day locally, so its report pages show it.
  assert.deepEqual(localOf(deviceB)['2026-12-08'], day('late'));
});

test('if the cloud cannot be read, nothing is written and the day stays queued', async () => {
  const device = makeLocalStorage();
  globalThis.localStorage = device;
  cloud.rows.set('daily_overrides', { value: JSON.stringify({ '2026-12-01': day('gov') }), updated_at: 't0' });

  device.setItem(OVERRIDES_KEY, JSON.stringify({ '2026-12-09': day('sick') }));
  cloud.failReads = true;
  const res = await pushDailyOverrides(['2026-12-09']);
  assert.equal(res.ok, false);
  assert.equal(cloud.writes, 0, 'must not overwrite the cloud blindly');

  // Connection back: the next save of any day also delivers the queued one.
  cloud.failReads = false;
  device.setItem(OVERRIDES_KEY, JSON.stringify({ '2026-12-09': day('sick'), '2026-12-10': day('late') }));
  assert.equal((await pushDailyOverrides(['2026-12-10'])).ok, true);
  assert.deepEqual(Object.keys(cloudOf(cloud)).sort(), ['2026-12-01', '2026-12-09', '2026-12-10']);
});

test('resetting a day removes only that day from the cloud', async () => {
  const device = makeLocalStorage();
  globalThis.localStorage = device;
  cloud.rows.set('daily_overrides', {
    value: JSON.stringify({ '2026-12-08': day('late'), '2026-12-09': day('sick') }), updated_at: 't0',
  });
  device.setItem(OVERRIDES_KEY, JSON.stringify({ '2026-12-08': day('late') })); // 9 Dec reset here
  assert.equal((await pushDailyOverrides(['2026-12-09'])).ok, true);
  assert.deepEqual(Object.keys(cloudOf(cloud)), ['2026-12-08']);
});

test('auto-filled scan data never replaces a day someone already saved', async () => {
  const device = makeLocalStorage();
  globalThis.localStorage = device;
  cloud.rows.set('daily_overrides', { value: JSON.stringify({ '2026-12-08': day('late') }), updated_at: 't0' });

  device.setItem(OVERRIDES_KEY, JSON.stringify({ '2026-12-08': day('present') }));
  const res = await pushDailyOverrides(['2026-12-08'], { keepExisting: true });
  assert.equal(res.ok, true);
  assert.deepEqual(cloudOf(cloud)['2026-12-08'], day('late'));
  assert.deepEqual(localOf(device)['2026-12-08'], day('late'), 'the saved version is what the screen should show');
});

test('a cloud refresh keeps local days that have not reached the cloud yet', async () => {
  const device = makeLocalStorage();
  globalThis.localStorage = device;
  device.setItem(OVERRIDES_KEY, JSON.stringify({ '2026-12-09': day('sick') }));
  cloud.failReads = true;
  await pushDailyOverrides(['2026-12-09']); // queued, not delivered

  const merged = JSON.parse(mergePendingIntoCloud(JSON.stringify({ '2026-12-08': day('late') })));
  assert.deepEqual(Object.keys(merged).sort(), ['2026-12-08', '2026-12-09']);
});

test('applyDailyChanges sets and deletes only the listed days', () => {
  const base = { a: 1, b: 2, c: 3 };
  const local = { a: 10, d: 40 };
  assert.deepEqual(applyDailyChanges(base, local, ['a', 'b', 'd']), { a: 10, c: 3, d: 40 });
  assert.deepEqual(base, { a: 1, b: 2, c: 3 }, 'input is not mutated');
});
