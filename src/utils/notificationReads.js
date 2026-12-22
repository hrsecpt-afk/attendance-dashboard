// Which notifications a user has read: one list per account, kept in this
// browser and in app_state['notif_read:<user id>'].
//
// There used to be a single list for everybody. The director opening request
// 167 marked "167" as read, and when it was approved its requester got no
// badge for it.
import { readAppStateForUpdate, setAppState } from './appState.js';

const MAX_IDS = 300; // the bell only ever shows the newest few dozen
const keyFor = (userId) => `notif_read:${userId}`;

const parse = (raw) => {
  try {
    const list = JSON.parse(raw || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
};
const merge = (...lists) => [...new Set(lists.flat())].slice(-MAX_IDS);

export const readLocalReads = (userId) => parse(localStorage.getItem(keyFor(userId)));

const keepLocally = (userId, ids) => {
  try { localStorage.setItem(keyFor(userId), JSON.stringify(ids)); } catch { /* storage full */ }
};

// What was read here or on the user's other devices.
export const loadReads = async (userId) => {
  const { value } = await readAppStateForUpdate(keyFor(userId));
  const ids = merge(parse(value), readLocalReads(userId));
  keepLocally(userId, ids);
  return ids;
};

export const saveReads = async (userId, ids) => {
  keepLocally(userId, merge(ids));
  const { ok, value } = await readAppStateForUpdate(keyFor(userId));
  if (ok) await setAppState(keyFor(userId), JSON.stringify(merge(parse(value), ids)));
};
