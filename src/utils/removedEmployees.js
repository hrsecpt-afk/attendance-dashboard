// ============================================================================
// People an admin removed from the roster
// ----------------------------------------------------------------------------
// Anyone in the face-scan system who is not on the roster is enrolled as a new
// hire. That also applied to people who had just been removed: they were back
// at the next page load under a new id, cut off from their history and with a
// second login. Removals are remembered in app_state['removed_employees'], as
// [{ id, name, removedAt }], and automatic enrolment leaves those people out.
// Adding one of them by hand takes them off the list and gives the old id back.
// ============================================================================
import { readAppStateForUpdate, setAppState } from './appState.js';
import { cleanNameForMatch } from './nameMatch.js';
import { nextEmployeeId } from './employeeIds.js';

const REMOVED_KEY = 'removed_employees';

// Throws on data it cannot read: an empty list would enrol everybody again.
export const parseRemoved = (raw) => {
  const list = raw ? JSON.parse(raw) : [];
  if (!Array.isArray(list)) throw new Error('removed_employees is not a list');
  return list;
};

export const findRemoved = (list, name) =>
  (list || []).find((entry) => cleanNameForMatch(entry.name) === cleanNameForMatch(name)) || null;
export const dropRemoved = (list, name) =>
  (list || []).filter((entry) => cleanNameForMatch(entry.name) !== cleanNameForMatch(name));
export const addRemoved = (list, employee, removedAt) =>
  [...dropRemoved(list, employee.name), { id: employee.id, name: employee.name, removedAt }];
export const removedNameKeys = (list) => new Set((list || []).map((entry) => cleanNameForMatch(entry.name)));

// The person's old id if they were removed before and nobody else has it now,
// otherwise the next free one.
export const idForAddedEmployee = ({ name, roster, users, removed }) => {
  const old = findRemoved(removed, name)?.id;
  const taken = (roster || []).some((emp) => String(emp.id) === String(old))
    || (users || []).some((user) => String(user.employeeId) === String(old)
      && cleanNameForMatch(user.displayName) !== cleanNameForMatch(name));
  return Number.isInteger(old) && !taken ? old : nextEmployeeId(roster, users);
};

export const loadRemoved = async () => {
  const { ok, value } = await readAppStateForUpdate(REMOVED_KEY);
  if (!ok) throw new Error('อ่านรายชื่อผู้ที่ถูกลบจากระบบคลาวด์ไม่สำเร็จ');
  return parseRemoved(value);
};

const save = async (list) => {
  if (!(await setAppState(REMOVED_KEY, JSON.stringify(list)))) throw new Error('บันทึกขึ้นระบบคลาวด์ไม่สำเร็จ');
};

// Call before taking the person off the roster; throws if it was not stored.
export const rememberRemoved = async (employee) =>
  save(addRemoved(await loadRemoved(), employee, new Date().toISOString()));

// Call after adding somebody by hand.
export const forgetRemoved = async (name) => {
  const list = await loadRemoved();
  if (findRemoved(list, name)) await save(dropRemoved(list, name));
};
