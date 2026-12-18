// ============================================================================
// Saved daily reports (`daily_overrides`) - cloud sync
// ----------------------------------------------------------------------------
// Every saved day lives in ONE app_state value: a map of date → that day's
// statuses. Each save used to upload this device's whole map. A device whose
// copy was older - opened before someone else saved, or offline at the time -
// therefore deleted every day it had not seen yet, just by saving another day,
// or even by opening a date and letting the scan data auto-fill it. That is how
// a day could be saved, and then be missing later.
//
// A save now reads the current cloud copy, changes only the days this device
// actually edited, and writes that back. Days that could not be delivered stay
// queued in localStorage and go with the next save.
// ============================================================================

import { readAppStateForUpdate, setAppState } from './appState.js';

export const OVERRIDES_KEY = 'attendance_dashboard_daily_overrides';
const PENDING_KEY = 'attendance_dashboard_daily_overrides_pending';
const CLOUD_KEY = 'daily_overrides';

const readJson = (key, fallback) => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
};

const readLocal = () => readJson(OVERRIDES_KEY, {});
const getPending = () => {
  const list = readJson(PENDING_KEY, []);
  return Array.isArray(list) ? list : [];
};
const setPending = (dates) => {
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify([...new Set(dates)]));
  } catch (e) {
    console.warn('Could not record days waiting to sync', e);
  }
};

// A copy of `base` where each listed date takes this device's version: set if
// the device has the day, removed if it does not (it was reset here).
export const applyDailyChanges = (base, local, dates) => {
  const next = { ...(base || {}) };
  (dates || []).forEach(date => {
    if (local && Object.prototype.hasOwnProperty.call(local, date)) next[date] = local[date];
    else delete next[date];
  });
  return next;
};

// For a refresh from the cloud: the cloud copy, with any of this device's days
// that have not reached the cloud yet laid on top, so a refresh cannot drop them.
export const mergePendingIntoCloud = (cloudString) => {
  const pending = getPending();
  if (pending.length === 0) return cloudString;
  try {
    return JSON.stringify(applyDailyChanges(JSON.parse(cloudString || '{}'), readLocal(), pending));
  } catch {
    return cloudString;
  }
};

// The cloud copy of one day, or null. `ok: false` means the cloud could not be
// read, which is not the same as the day not being there.
export const fetchCloudDay = async (date) => {
  const { ok, value } = await readAppStateForUpdate(CLOUD_KEY);
  if (!ok) return { ok: false, entry: null };
  try {
    const map = JSON.parse(value || '{}');
    return { ok: true, entry: map[date] ?? null };
  } catch {
    return { ok: false, entry: null };
  }
};

// Send this device's version of `dates` (plus anything still queued) to the
// cloud. With `keepExisting`, a listed day the cloud already has is left alone
// and copied down instead - for automatic fills that must never replace a day
// somebody saved.
// Returns { ok, snapshot }: `snapshot` is the cloud value when ok.
export const pushDailyOverrides = async (dates, { keepExisting = false } = {}) => {
  setPending([...getPending(), ...(dates || [])]);

  const { ok: readOk, value } = await readAppStateForUpdate(CLOUD_KEY);
  const localBefore = readLocal();
  if (!readOk) return { ok: false, snapshot: JSON.stringify(localBefore) };

  let cloud;
  try {
    cloud = JSON.parse(value || '{}');
    if (!cloud || typeof cloud !== 'object' || Array.isArray(cloud)) throw new Error('not a map');
  } catch (e) {
    // Writing over a value we cannot read would destroy it.
    console.error('daily_overrides in the cloud is unreadable; not overwriting it', e);
    return { ok: false, snapshot: JSON.stringify(localBefore) };
  }

  const pending = getPending();
  const toSend = keepExisting
    ? pending.filter(d => !(dates.includes(d) && Object.prototype.hasOwnProperty.call(cloud, d)))
    : pending;
  const merged = applyDailyChanges(cloud, localBefore, toSend);
  const snapshot = JSON.stringify(merged);

  const wrote = await setAppState(CLOUD_KEY, snapshot);
  if (!wrote) return { ok: false, snapshot: JSON.stringify(localBefore) };

  // The user may have saved again while the request was in flight. Only clear
  // what went up unchanged, and keep this device's newer edits on top.
  const localAfter = readLocal();
  const same = (d) => JSON.stringify(localAfter[d]) === JSON.stringify(localBefore[d]);
  const delivered = new Set(pending.filter(d => !toSend.includes(d) || same(d)));
  const stillPending = getPending().filter(d => !delivered.has(d));
  setPending(stillPending);

  try {
    localStorage.setItem(OVERRIDES_KEY, JSON.stringify(applyDailyChanges(merged, localAfter, stillPending)));
  } catch (e) {
    console.warn('Could not store the merged daily reports locally', e);
  }
  return { ok: true, snapshot };
};
