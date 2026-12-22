// Approved trips out of the workplace, for the "ออกนอกสถานที่" statistics.
//
// Approving a request used to add to the roster's stored totals, but only when
// the request carried a roster id - which none do - so no trip was ever
// counted. They are worked out from the requests instead, which also means a
// cancelled trip disappears again.
import { getSupabaseConfig } from '../config/supabaseConfig.js';
import { createEmployeeMatcher } from './dayStatuses.js';

const PAGE = 1000;
const HOURS_PER_DAY = 8;
export const isAwayStatus = (status) => status === 'gov' || status === 'work';
export const hoursToDays = (hours) => parseFloat((hours / HOURS_PER_DAY).toFixed(1));

export const fetchApprovedDuties = async (fetchImpl = fetch) => {
  const cfg = getSupabaseConfig();
  const rows = [];
  for (let offset = 0; ; offset += PAGE) {
    const res = await fetchImpl(`${cfg.url}/rest/v1/duty_requests?select=employee_id,employee_name,duty_date,time_out,time_in,hours,status`
      + `&status=in.(approved,completed)&order=id&limit=${PAGE}&offset=${offset}`, {
      headers: { apikey: cfg.key, Authorization: `Bearer ${cfg.key}` },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const page = await res.json();
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
};

// [{ employeeId, date, hours }]. The same trip sent twice counts once. A day
// the daily report already has as ไปราชการ is left out: it is counted there.
export const dutyTrips = ({ employees, duties, dailyReports }) => {
  const match = createEmployeeMatcher(employees);
  const seen = new Set();
  const trips = [];
  (duties || []).forEach((row) => {
    if (row.status !== 'approved' && row.status !== 'completed') return;
    const emp = match({ name: row.employee_name, ids: row.employee_id != null ? [row.employee_id] : [] });
    if (!emp || !row.duty_date) return;
    const key = [emp.id, row.duty_date, row.time_out, row.time_in].join('|');
    if (seen.has(key) || isAwayStatus(dailyReports?.[row.duty_date]?.statuses?.[emp.id])) return;
    seen.add(key);
    trips.push({ employeeId: emp.id, date: row.duty_date, hours: Number(row.hours) || 0 });
  });
  return trips;
};

// { [key]: { count, hours } }, per employee unless `keyOf` says otherwise.
export const tripTotals = (trips, keyOf = (trip) => trip.employeeId) => {
  const totals = {};
  trips.forEach((trip) => {
    const total = (totals[keyOf(trip)] ||= { count: 0, hours: 0 });
    total.count += 1;
    total.hours += trip.hours;
  });
  return totals;
};
