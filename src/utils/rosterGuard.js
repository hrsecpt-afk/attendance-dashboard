// ============================================================================
// Roster write guard (`employees_data` in app_state)
// ----------------------------------------------------------------------------
// The roster on screen is not always the real one. Before the cloud copy
// arrives it is the bundled attendance.json, and when the cloud read failed it
// used to be rebuilt from the face-scan system - raw scan names ("นางสาว
// นางสาวฤทัยรัตน์ ..."), ids from this browser's cache or the scan uuid, and
// monthly leave history reset. Two seconds later that stand-in was written over
// the real roster, renumbering people: logins then opened as somebody else and
// saved daily reports, which are keyed by employee id, stopped lining up.
//
// So the roster may only be written to the cloud once this page has loaded it
// from the cloud, or has confirmed the cloud really has none yet.
// ============================================================================

import { setAppState } from './appState.js';

let confirmed = false;

export const markRosterConfirmed = () => { confirmed = true; };
export const isRosterConfirmed = () => confirmed;
export const resetRosterGuardForTests = () => { confirmed = false; };

export const writeRosterToCloud = async (serialized) => {
  if (!confirmed) {
    console.warn('ไม่เขียนรายชื่อบุคลากรขึ้นคลาวด์: รายชื่อบนหน้าจอยังไม่ได้โหลดจากคลาวด์สำเร็จ');
    return false;
  }
  return setAppState('employees_data', serialized);
};

// Why a roster edit cannot go ahead right now, or '' if it can. Callers check
// this before changing anything, so an edit is either saved or visibly refused -
// never applied on screen and then lost because the cloud write was refused.
// `needsUsers`: the edit hands out a new employee id, which must wait for the
// full account list (an id a login still points at is not free).
export const rosterEditBlockedReason = ({ needsUsers = false, usersLoaded = true } = {}) => {
  if (!confirmed) {
    return 'ยังโหลดรายชื่อบุคลากรจากระบบคลาวด์ไม่สำเร็จ จึงยังแก้ไขบุคลากรไม่ได้ กรุณาตรวจสอบอินเทอร์เน็ตแล้วรีเฟรชหน้า';
  }
  if (needsUsers && !usersLoaded) {
    return 'ยังโหลดรายชื่อบัญชีผู้ใช้ไม่เสร็จ กรุณารอสักครู่แล้วลองเพิ่มบุคลากรอีกครั้ง';
  }
  return '';
};

// What to do with the result of reading the cloud roster, as { source, rows }:
//   'cloud'   - use `rows`
//   'seed'    - the cloud has no roster, or an empty list (the app never saves
//               one), so building one from scan data is fine
//   'keep'    - the read failed: leave the screen as it is, write nothing, and
//               let the next refresh try again
//   'corrupt' - the cloud holds something that is not a roster: never write
//               over it; an admin has to look at it
export const decideRosterLoad = ({ ok, value }) => {
  if (!ok) return { source: 'keep', rows: null };
  if (!value) return { source: 'seed', rows: null };
  let rows;
  try {
    rows = JSON.parse(value);
  } catch {
    return { source: 'corrupt', rows: null };
  }
  if (!Array.isArray(rows)) return { source: 'corrupt', rows: null };
  if (rows.length === 0) return { source: 'seed', rows: null };
  return { source: 'cloud', rows };
};
