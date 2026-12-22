// Adding people to the roster and taking them off, for the three screens that
// can do it. Both throw when the cloud did not take the change, so a screen
// never reports success for something that is undone by the next page load.
import { getMainSupabaseConfig } from '../config/supabaseConfig.js';
import { createEmptyLeave, MONTHS_LIST, serializeEmployeesForCloud } from './leaveDataHelpers.js';
import { writeRosterToCloud } from './rosterGuard.js';
import { loadRemoved, rememberRemoved, forgetRemoved, idForAddedEmployee } from './removedEmployees.js';

// The main project's copy of the roster. Its daily attendance rows refer to it;
// nothing in the app reads it back, so a failure here is only logged.
const mainTable = async (path, method, body) => {
  const cfg = getMainSupabaseConfig();
  if (!cfg?.url || !cfg?.key) return;
  try {
    const res = await fetch(`${cfg.url}/rest/v1/${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        apikey: cfg.key,
        Authorization: `Bearer ${cfg.key}`,
        ...(method === 'POST' ? { Prefer: 'resolution=merge-duplicates' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!res.ok) console.error(`${method} ${path} failed`, res.status, await res.text());
  } catch (e) {
    console.error(`${method} ${path} failed`, e);
  }
};

const storeRoster = async (roster) => {
  if (!(await writeRosterToCloud(serializeEmployeesForCloud(roster)))) {
    throw new Error('บันทึกรายชื่อขึ้นระบบคลาวด์ไม่สำเร็จ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่');
  }
};

// `details`: { name, position, location, ... }. Returns { employee, roster }.
export const addEmployeeToRoster = async ({ details, roster, users }) => {
  const id = idForAddedEmployee({ name: details.name, roster, users, removed: await loadRemoved() });
  const employee = {
    ...details,
    id,
    leaves: Object.fromEntries(MONTHS_LIST.map(({ key }) => [key, createEmptyLeave(30)])),
  };
  const nextRoster = [...roster, employee];
  await storeRoster(nextRoster);
  // Left on the list, they would only miss automatic enrolment - and they are
  // on the roster now.
  await forgetRemoved(details.name).catch((e) => console.error('Could not update the removed list', e));
  await mainTable('employees', 'POST', { id, full_name: employee.name, position: employee.position, location: employee.location });
  return { employee, roster: nextRoster };
};

// Returns the roster without them. The removal is noted first: if only the
// second write worked, the scan system would enrol them again.
export const removeEmployeeFromRoster = async ({ employee, roster }) => {
  await rememberRemoved(employee);
  const nextRoster = roster.filter((emp) => emp.id !== employee.id);
  try {
    await storeRoster(nextRoster);
  } catch (e) {
    await forgetRemoved(employee.name).catch(() => {});
    throw e;
  }
  await mainTable(`employees?id=eq.${employee.id}`, 'DELETE');
  return nextRoster;
};
