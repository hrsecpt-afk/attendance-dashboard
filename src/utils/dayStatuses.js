// What each person's status was on one day, from the saved daily report, the
// face scans and the approved leave requests. Pure; shared by the daily report
// and the absence report so both follow the same rules.
import { cleanNameForMatch } from './nameMatch.js';
import { participantsOn, statusesWithoutActivities } from './activityDays.js';

const editDistance = (a, b) => {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = row;
  }
  return prev[b.length];
};

// Finds the roster entry for a scan or leave row: by name, then by roster id,
// then by a name at most two letters off (ปิ่นประดิบ / ปิ่นประดับ).
export const createEmployeeMatcher = (employees) => {
  const list = (employees || []).map((emp) => ({ emp, key: cleanNameForMatch(emp.name) }));
  const byName = new Map(list.map(({ emp, key }) => [key, emp]));
  const byId = new Map(list.map(({ emp }) => [String(emp.id), emp]));
  const seen = new Map();
  return ({ name, ids = [] }) => {
    const key = cleanNameForMatch(name);
    const exact = (key && byName.get(key)) || ids.map((id) => byId.get(String(id))).find(Boolean);
    if (exact) return exact;
    if (key.length < 4) return null;
    if (!seen.has(key)) {
      let best = null;
      let bestDistance = 3;
      list.forEach((item) => {
        if (Math.abs(item.key.length - key.length) > 2) return;
        const distance = editDistance(key, item.key);
        if (distance < bestDistance) { best = item.emp; bestDistance = distance; }
      });
      seen.set(key, best);
    }
    return seen.get(key);
  };
};

const scanTime = (row) => {
  const value = row.checked_at || row.check_time || row.time || row.created_at || row.timestamp || row.check_in_time || row.work_time;
  if (!value) return '-';
  if (String(value).includes('T')) {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) {
      return [date.getHours(), date.getMinutes(), date.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
    }
  }
  return String(value);
};

const SCAN_STATUS = {
  late: 'late', 'สาย': 'late',
  gov: 'gov', 'ไปราชการ': 'gov',
  sick: 'sick', 'ลาป่วย': 'sick',
  personal: 'personal', 'ลากิจ': 'personal', 'ลากิจส่วนตัว': 'personal',
  vacation: 'vacation', 'ลาพักผ่อน': 'vacation',
  maternity: 'maternity', 'ลาคลอด': 'maternity',
  ontime: 'present', present: 'present', normal: 'present', 'มาปกติ': 'present',
};

const isCheckIn = (row) => !row.check_type || ['check_in', 'checkin'].includes(String(row.check_type).trim().toLowerCase());

// Only the people who scanned; everybody else is simply not in the result.
export const statusesFromScans = (employees, rows, match = createEmployeeMatcher(employees)) => {
  const statuses = {};
  const times = {};
  (rows || []).filter(isCheckIn).forEach((row) => {
    const person = row.employees || row.employee || {};
    const emp = match({
      name: person.full_name || person.name || person.fullname || row.employee_name || row.name || '',
      ids: [person.employee_code, person.id, row.employee_id].filter((id) => id != null),
    });
    if (!emp) return;
    const time = scanTime(row);
    const hasTime = time !== '-' && time !== '00:00:00' && time !== '00:00';
    const place = String(row.location_type || '').trim().toLowerCase();
    statuses[emp.id] = place === 'outside_school' || place === 'outside'
      ? 'gov'
      : SCAN_STATUS[String(row.status || '').trim().toLowerCase()] || (hasTime ? 'present' : 'absent');
    times[emp.id] = hasTime ? time : '-';
  });
  return { statuses, times };
};

const LEAVE_STATUS = [
  ['ลาป่วย', 'sick'], ['sick', 'sick'],
  ['ลากิจ', 'personal'], ['personal', 'personal'],
  ['ลาคลอด', 'maternity'], ['maternity', 'maternity'],
  ['ลาพักผ่อน', 'vacation'], ['vacation', 'vacation'],
  // ลาอุปสมบท has no status in the daily report, so it is left alone.
];

export const leaveTypeToStatus = (leaveType) => {
  const type = String(leaveType || '').trim();
  const found = LEAVE_STATUS.find(([prefix]) => type.startsWith(prefix));
  return found ? found[1] : null;
};

// Leave covering `date`, as Map(employee id → { status, approved, leaveType }).
// An approved request wins over a pending one for the same person.
export const leavesOnDay = (employees, leaves, date, match = createEmployeeMatcher(employees)) => {
  const byEmployee = new Map();
  (leaves || []).forEach((row) => {
    if (row.start_date > date || row.end_date < date) return;
    const status = leaveTypeToStatus(row.leave_type);
    // Leave rows can carry the scan system's id, which means nothing here.
    const emp = status && match({ name: row.employee_name, ids: row.employee_id != null ? [row.employee_id] : [] });
    if (!emp) return;
    const approved = row.status === 'approved';
    if (byEmployee.get(String(emp.id))?.approved && !approved) return;
    byEmployee.set(String(emp.id), { status, approved, leaveType: row.leave_type });
  });
  return byEmployee;
};

// The saved report for a day, completed with later scans and approved leave.
//
// Only people still marked absent are filled in: any other status may have been
// set by hand. A leave that disagrees with such a status is returned in
// `conflicts` for somebody to look at.
//
// Then come the participants of an activity away from the centre (see
// activityDays.js); `activities` null means those are not known.
//
// A day nobody saved is built from its scans, but only if at least half the
// roster scanned or, on a `workday`, took part in an activity. Otherwise it was
// a weekend, a holiday, or a day the scanner was down, and everyone would come
// out absent; null then.
export const completeDay = ({ employees, saved, scans, leaves, activities = null, workday = true, date, match = createEmployeeMatcher(employees) }) => {
  const scanned = statusesFromScans(employees, scans, match);
  const participants = participantsOn(activities, date);
  const accountedFor = employees.filter((emp) => scanned.statuses[emp.id] || (workday && participants.has(String(emp.id))));
  if (!saved && accountedFor.length < employees.length / 2) return null;

  const onLeave = leavesOnDay(employees, (leaves || []).filter((row) => row.status === 'approved'), date, match);
  const before = saved?.statuses || {};
  const statuses = activities ? statusesWithoutActivities(saved) : { ...before };
  const times = { ...(saved?.times || {}) };
  const absentAnyway = new Set((saved?.confirmedAbsent || []).map(String));
  const byActivity = activities ? [] : saved?.byActivity || [];
  const filled = [];
  const conflicts = [];

  employees.forEach((emp) => {
    const id = String(emp.id);
    const known = statuses[id];
    const leave = onLeave.get(id);
    if (!known || known === 'absent') {
      const scan = scanned.statuses[id];
      const activity = absentAnyway.has(id) || (saved && !known) ? undefined : participants.get(id);
      const found = (scan !== 'absent' && scan) || leave?.status;
      // Missing from a saved day usually means they joined later: not absent.
      const to = found || (activity && 'gov') || known || (saved ? undefined : 'absent');
      if (to) statuses[id] = to;
      if (to && !found && activity) byActivity.push(id);
      if (to && to !== before[id]) {
        times[id] = scan ? scanned.times[id] : '-';
        filled.push({ id: emp.id, name: emp.name, from: before[id] || null, to, ...(!found && activity ? { activity } : {}) });
      }
    }
    if (leave && statuses[id] !== leave.status) {
      conflicts.push({ id: emp.id, name: emp.name, date, leaveType: leave.leaveType, status: statuses[id] || null });
    }
  });

  const entry = { ...(saved || {}), statuses, times };
  if (byActivity.length > 0) entry.byActivity = byActivity;
  else delete entry.byActivity;
  return { entry, filled, conflicts, unsaved: !saved };
};
