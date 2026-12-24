// ============================================================================
// The kinds of leave, and what differs between them
// ----------------------------------------------------------------------------
// ระเบียบสำนักนายกรัฐมนตรีว่าด้วยการลาของข้าราชการ พ.ศ. 2555 ข้อ 10: leave is
// counted in calendar days, weekends and holidays included, except ลาป่วย,
// ลากิจส่วนตัว and ลาพักผ่อน (and ลาไปช่วยเหลือภริยา), which are counted in
// working days. Everything used to be counted like sick leave.
//
// `field` names the entitlement, the monthly statistics and the daily report
// status alike.
// ============================================================================
import { countWorkingDays } from './holidays.js';

export const LEAVE_TYPES = [
  { name: 'ลาป่วย', field: 'sick', halfDay: true, color: 'var(--red)' },
  { name: 'ลากิจ', field: 'personal', halfDay: true, color: 'var(--yellow)' },
  { name: 'ลาคลอด', field: 'maternity', calendarDays: true, color: 'var(--secondary)' },
  { name: 'ลาพักผ่อน', field: 'vacation', halfDay: true, color: 'var(--cyan)' },
  { name: 'ลาอุปสมบท', field: 'ordination', calendarDays: true, color: 'var(--primary)' },
];

// From a stored leave_type: 'ลาป่วย (ครึ่งวันเช้า)', or 'sick' in older rows.
export const leaveTypeOf = (leaveType) => {
  const text = String(leaveType || '').trim();
  return LEAVE_TYPES.find((type) => type.field === text || text.startsWith(type.name)) || null;
};

export const leaveUnit = (leaveType) => (leaveTypeOf(leaveType)?.calendarDays ? 'วัน' : 'วันทำการ');

const calendarDays = (start, end) => {
  const days = (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000 + 1;
  return days > 0 ? days : 0; // also when a date is missing
};

// `slot`: 'full', 'morning' or 'afternoon'
export const countLeaveDays = ({ leaveType, start, end, holidays, slot = 'full' }) => {
  const type = leaveTypeOf(leaveType);
  if (type?.calendarDays) return calendarDays(start, end);
  const days = countWorkingDays(start, end, holidays);
  return days === 1 && slot !== 'full' && type?.halfDay ? 0.5 : days;
};
