// ============================================================================
// Leave entitlement and what is left of it
// ----------------------------------------------------------------------------
// What is left is worked out, never stored: the yearly entitlement minus the
// approved requests of that fiscal year. It used to be a counter in the scan
// project's leave_balances table, which this app cannot see any rows of, so
// approving a request changed nothing and everybody always had the full 30 days.
// Worked out this way, approving, cancelling and rejecting need no bookkeeping.
//
// Entitlements that differ from the default live in app_state['leave_quotas']:
//   { all: {...} | null, byEmployee: { [id]: {...} } }
// ============================================================================
import { getSupabaseConfig } from '../config/supabaseConfig.js';
import { readAppStateForUpdate, setAppState } from './appState.js';
import { createEmployeeMatcher } from './dayStatuses.js';
import { fiscalYearOf, fiscalYearStart } from './fiscalYear.js';

export const DEFAULT_QUOTA = { sick: 30, personal: 45, maternity: 90, vacation: 30, ordination: 120 };
const QUOTA_KEY = 'leave_quotas';
const PAGE = 1000;

const FIELD_PREFIXES = [
  ['ลาป่วย', 'sick'], ['ลากิจ', 'personal'], ['ลาคลอด', 'maternity'],
  ['ลาพักผ่อน', 'vacation'], ['ลาอุปสมบท', 'ordination'],
];

// Which entitlement a leave type uses, or null for one that has none.
export const leaveField = (leaveType) => {
  const type = String(leaveType || '').trim();
  if (type in DEFAULT_QUOTA) return type;
  const found = FIELD_PREFIXES.find(([prefix]) => type.startsWith(prefix));
  return found ? found[1] : null;
};

// Throws on data it cannot read, so that nobody saves over it.
export const parseQuotas = (raw) => {
  const stored = raw ? JSON.parse(raw) : {};
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) throw new Error('leave_quotas is not an object');
  return { all: stored.all || null, byEmployee: stored.byEmployee || {} };
};

// The entitlement somebody set for this person (or for everybody), or null.
export const customQuotaFor = (quotas, employeeId) => quotas?.byEmployee?.[String(employeeId)] || quotas?.all || null;
export const quotaFor = (quotas, employeeId) => ({ ...DEFAULT_QUOTA, ...customQuotaFor(quotas, employeeId) });

export const withEmployeeQuota = (quotas, employeeId, quota) =>
  ({ ...quotas, byEmployee: { ...quotas.byEmployee, [String(employeeId)]: quota } });
// Setting it for everybody replaces what was set for single people.
export const withQuotaForAll = (quota) => ({ all: quota, byEmployee: {} });

// Later lists win for a request that is in several.
export const mergeRequests = (...lists) => [...new Map(lists.flat().map((row) => [String(row.id), row])).values()];

// { [employee id]: { sick, personal, maternity, vacation, ordination } } in days.
// Negative means more was approved than the entitlement.
export const remainingBalances = ({ employees, requests, quotas, fiscalYear }) => {
  const match = createEmployeeMatcher(employees);
  const left = Object.fromEntries((employees || []).map((emp) => [emp.id, quotaFor(quotas, emp.id)]));
  (requests || []).forEach((row) => {
    if (row.status !== 'approved' || fiscalYearOf(row.start_date) !== Number(fiscalYear)) return;
    const field = leaveField(row.leave_type);
    const emp = field && match({ name: row.employee_name, ids: row.employee_id != null ? [row.employee_id] : [] });
    if (emp) left[emp.id][field] = parseFloat((left[emp.id][field] - (Number(row.days) || 0)).toFixed(1));
  });
  return left;
};

// Approved requests from the previous fiscal year on (a request can be about
// last year's days), a few hundred bytes each.
export const fetchApprovedLeave = async (fiscalYear, fetchImpl = fetch) => {
  const cfg = getSupabaseConfig();
  const rows = [];
  for (let offset = 0; ; offset += PAGE) {
    const res = await fetchImpl(`${cfg.url}/rest/v1/leave_requests?select=id,employee_id,employee_name,leave_type,start_date,days,status`
      + `&status=eq.approved&start_date=gte.${fiscalYearStart(Number(fiscalYear) - 1)}&order=id&limit=${PAGE}&offset=${offset}`, {
      headers: { apikey: cfg.key, Authorization: `Bearer ${cfg.key}` },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const page = await res.json();
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
};

export const loadQuotas = async () => {
  const { ok, value } = await readAppStateForUpdate(QUOTA_KEY);
  if (!ok) throw new Error('อ่านโควตาวันลาจากระบบคลาวด์ไม่สำเร็จ');
  return parseQuotas(value);
};

// Applies `change` to the cloud copy as it is now, and returns the new quotas.
export const updateQuotas = async (change) => {
  const next = change(await loadQuotas());
  if (!(await setAppState(QUOTA_KEY, JSON.stringify(next)))) throw new Error('บันทึกโควตาวันลาขึ้นระบบคลาวด์ไม่สำเร็จ');
  return next;
};
