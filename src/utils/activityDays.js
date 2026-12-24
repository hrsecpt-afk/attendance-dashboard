// ============================================================================
// Activity days: the centre works somewhere else and not everybody scans
// ----------------------------------------------------------------------------
// Without a scan or approved leave a person counts as absent. For an activity
// away from the centre an admin lists who took part; those of them who would be
// absent count as ไปราชการ ('gov') instead. A scan, approved leave, or a status
// set by hand always comes first, and no check-in time is made up.
//
// app_state['activity_days'] = [{ id, name, start, end, employeeIds }]
//
// A saved daily report keeps two lists next to its statuses:
//   byActivity      - ids whose 'gov' comes from an activity, so that changing
//                     or deleting the activity takes it back
//   confirmedAbsent - participants an admin marked absent all the same
// ============================================================================
import { readAppStateForUpdate, setAppState } from './appState.js';

const ACTIVITY_KEY = 'activity_days';
const AWAY = 'gov';

// Throws on data it cannot read, so that nobody saves over it.
export const parseActivities = (raw) => {
  const list = raw ? JSON.parse(raw) : [];
  if (!Array.isArray(list)) throw new Error('activity_days is not a list');
  return list;
};

// Map(employee id as string → activity name) for one day.
export const participantsOn = (activities, date) => {
  const names = new Map();
  (activities || []).forEach((activity) => {
    if (date < activity.start || date > activity.end) return;
    (activity.employeeIds || []).forEach((id) => names.set(String(id), activity.name));
  });
  return names;
};

// Statuses as they were before any activity was applied.
export const statusesWithoutActivities = (entry) => {
  const statuses = { ...(entry?.statuses || {}) };
  (entry?.byActivity || []).forEach((id) => { if (statuses[id] === AWAY) statuses[id] = 'absent'; });
  return statuses;
};

// One day's report with the activities as they are now. `activities` null means
// they have not been read yet: the report is then left exactly as stored.
export const withActivities = (entry, activities, date) => {
  if (!entry?.statuses || !activities || Object.keys(entry.statuses).length === 0) return entry;
  const participants = participantsOn(activities, date);
  if (participants.size === 0 && !entry.byActivity?.length) return entry;

  const statuses = statusesWithoutActivities(entry);
  const absentAnyway = new Set((entry.confirmedAbsent || []).map(String));
  const byActivity = [];
  participants.forEach((_name, id) => {
    // No status at all usually means they joined later: not absent, so nothing
    // to replace.
    if (absentAnyway.has(id) || statuses[id] !== 'absent') return;
    statuses[id] = AWAY;
    byActivity.push(id);
  });
  return { ...entry, statuses, byActivity };
};

// '' if the activity can be saved, otherwise what is wrong with it.
export const activityProblem = ({ name, start, end, employeeIds }) => {
  if (!String(name || '').trim()) return 'โปรดระบุชื่อกิจกรรม';
  if (!start || !end) return 'โปรดระบุวันที่';
  if (end < start) return 'วันสิ้นสุดต้องไม่ก่อนวันเริ่ม';
  if ((Date.parse(end) - Date.parse(start)) / 86400000 > 30) return 'กิจกรรมหนึ่งรายการยาวได้ไม่เกิน 31 วัน';
  if (!employeeIds?.length) return 'โปรดเลือกผู้เข้าร่วมอย่างน้อย 1 คน';
  return '';
};

export const withActivity = (list, activity) =>
  [...list.filter((a) => a.id !== activity.id), activity].sort((a, b) => b.start.localeCompare(a.start));
export const withoutActivity = (list, id) => list.filter((a) => a.id !== id);

// Who would change from absent, over the saved reports: [{ date, id }].
export const absencesCovered = (activity, reports) => Object.entries(reports || {})
  .filter(([date]) => date >= activity.start && date <= activity.end)
  .sort(([a], [b]) => a.localeCompare(b))
  .flatMap(([date, entry]) => (withActivities(entry, [activity], date)?.byActivity || []).map((id) => ({ date, id })));

export const loadActivities = async () => {
  const { ok, value } = await readAppStateForUpdate(ACTIVITY_KEY);
  if (!ok) throw new Error('อ่านวันกิจกรรมจากระบบคลาวด์ไม่สำเร็จ');
  return parseActivities(value);
};

// Applies `change` to the cloud copy as it is now, and returns the new list.
export const updateActivities = async (change) => {
  const next = change(await loadActivities());
  if (!(await setAppState(ACTIVITY_KEY, JSON.stringify(next)))) throw new Error('บันทึกวันกิจกรรมขึ้นระบบคลาวด์ไม่สำเร็จ');
  return next;
};
