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

// What to do with the result of reading the cloud roster:
//   'cloud' - use it
//   'seed'  - the cloud has none at all, so building one from scan data is fine
//   'keep'  - the read failed: leave the screen as it is, write nothing, and
//             let the next refresh try again
export const decideRosterLoad = ({ ok, value }) => {
  if (!ok) return 'keep';
  return value ? 'cloud' : 'seed';
};
