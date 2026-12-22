// Face scans and approved leave for a range of days, for filling in reports.
import { getSupabaseConfig } from '../config/supabaseConfig.js';

const PAGE = 1000; // Supabase returns at most this many rows per request
// Each day is about 115 scans; the project has run out of download quota
// before, so long ranges use the saved reports alone.
export const MAX_LIVE_DAYS = 62;

const fetchAllRows = async (cfg, query, fetchImpl) => {
  const rows = [];
  for (let offset = 0; ; offset += PAGE) {
    const res = await fetchImpl(`${cfg.url}/rest/v1/${query}&limit=${PAGE}&offset=${offset}`, {
      headers: { apikey: cfg.key, Authorization: `Bearer ${cfg.key}` },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const page = await res.json();
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
};

// Returns { scansByDate: { 'YYYY-MM-DD': [rows] }, leaves: [rows] }; throws if
// either cannot be read in full, since half the data would look like absences.
export const fetchLiveAttendance = async (startDate, endDate, fetchImpl = fetch) => {
  const cfg = getSupabaseConfig();
  if (!cfg?.url || !cfg?.key) throw new Error('Supabase is not configured');
  const [scans, leaves] = await Promise.all([
    fetchAllRows(cfg, 'attendance_logs?select=work_date,checked_at,check_type,status,location_type,employee_id,employees(id,full_name)'
      + `&work_date=gte.${startDate}&work_date=lte.${endDate}&order=checked_at,id`, fetchImpl),
    fetchAllRows(cfg, 'leave_requests?select=employee_id,employee_name,leave_type,start_date,end_date,status'
      + `&start_date=lte.${endDate}&end_date=gte.${startDate}&status=eq.approved&order=id`, fetchImpl),
  ]);
  const scansByDate = {};
  scans.forEach((row) => { (scansByDate[row.work_date] ||= []).push(row); });
  return { scansByDate, leaves };
};
