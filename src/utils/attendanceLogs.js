// Rows for the MAIN project's attendance_logs table, one per person who was
// not absent. Its employee_id column is an integer: a single uuid id in the
// batch (left on the roster by the old scan-data fallback) made Postgres reject
// the whole insert with 22P02. Such people are returned in `skipped`, by name,
// so everyone else is still saved and the admin knows whose id to fix.
const toIntegerId = (id) => {
  if (typeof id === 'number') return Number.isInteger(id) ? id : null;
  const text = String(id ?? '').trim();
  return /^\d+$/.test(text) ? Number(text) : null;
};

const toCheckTime = (time) => {
  const value = String(time ?? '').trim();
  if (!value || value === '-') return '00:00:00';
  return value.split(':').length === 2 ? `${value}:00` : value;
};

export const buildAttendanceLogRows = ({ employees, statuses, times, date }) => {
  const rows = [];
  const skipped = [];
  (employees || []).forEach(emp => {
    // No status at all means absent, as the report has always treated it.
    const status = (statuses || {})[emp.id];
    if (!status || status === 'absent') return;
    const employeeId = toIntegerId(emp.id);
    if (employeeId === null) {
      skipped.push({ id: emp.id, name: emp.name });
      return;
    }
    rows.push({
      employee_id: employeeId,
      employee_name: emp.name,
      work_date: date,
      check_time: toCheckTime((times || {})[emp.id]),
      check_type: 'check_in',
      status,
    });
  });
  return { rows, skipped };
};
