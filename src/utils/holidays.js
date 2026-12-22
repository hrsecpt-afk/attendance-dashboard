// Public holidays, for counting leave days and for "today is a holiday".
//
// Admins edit the list in the holiday calendar; it is stored in this browser
// and synced through app_settings. Years it has nothing for are filled in from
// the list below. It used to know 2025 only, so every holiday since then was
// counted as a working day.

export const HOLIDAYS_STORAGE_KEY = 'thai_public_holidays';

const o = (date, name) => ({ date, name, type: 'official' });
const sub = (date, name) => ({ date, name, type: 'substitute' });
const special = (date, name) => ({ date, name, type: 'special' });

export const BUILT_IN_HOLIDAYS = [
  // 2025 (2568)
  o('2025-01-01', 'วันขึ้นปีใหม่'), o('2025-02-12', 'วันมาฆบูชา'),
  o('2025-04-06', 'วันจักรี'), sub('2025-04-07', 'วันหยุดชดเชยวันจักรี'),
  o('2025-04-13', 'วันสงกรานต์'), o('2025-04-14', 'วันสงกรานต์'), o('2025-04-15', 'วันสงกรานต์'), sub('2025-04-16', 'วันหยุดชดเชยวันสงกรานต์'),
  o('2025-05-01', 'วันแรงงานแห่งชาติ'), o('2025-05-04', 'วันฉัตรมงคล'), sub('2025-05-05', 'วันหยุดชดเชยวันฉัตรมงคล'),
  o('2025-05-09', 'วันพืชมงคล'), o('2025-05-11', 'วันวิสาขบูชา'), sub('2025-05-12', 'วันหยุดชดเชยวันวิสาขบูชา'),
  special('2025-06-02', 'วันหยุดราชการ (กรณีพิเศษ)'), o('2025-06-03', 'วันเฉลิมพระชนมพรรษา สมเด็จพระนางเจ้าฯ'),
  o('2025-07-10', 'วันอาสาฬหบูชา'), o('2025-07-11', 'วันเข้าพรรษา'), o('2025-07-28', 'วันเฉลิมพระชนมพรรษา รัชกาลที่ 10'),
  special('2025-08-11', 'วันหยุดราชการ (กรณีพิเศษ)'), o('2025-08-12', 'วันแม่แห่งชาติ'),
  o('2025-10-13', 'วันนวมินทรมหาราช'), o('2025-10-23', 'วันปิยมหาราช'),
  o('2025-12-05', 'วันพ่อแห่งชาติ'), o('2025-12-10', 'วันรัฐธรรมนูญ'), o('2025-12-31', 'วันสิ้นปี'),

  // 2026 (2569): calendar of the Cabinet Secretariat (soc.go.th), plus the
  // cabinet's later special holidays: 28-29 Sep in four provinces including
  // Pathum Thani (letter นร 0505/ว 945) and 16 Dec nationwide.
  o('2026-01-01', 'วันขึ้นปีใหม่'), special('2026-01-02', 'วันหยุดราชการ (กรณีพิเศษ)'), o('2026-03-03', 'วันมาฆบูชา'),
  o('2026-04-06', 'วันจักรี'), o('2026-04-13', 'วันสงกรานต์'), o('2026-04-14', 'วันสงกรานต์'), o('2026-04-15', 'วันสงกรานต์'),
  o('2026-05-04', 'วันฉัตรมงคล'), o('2026-05-13', 'วันพืชมงคล'), o('2026-05-31', 'วันวิสาขบูชา'), sub('2026-06-01', 'วันหยุดชดเชยวันวิสาขบูชา'),
  o('2026-06-03', 'วันเฉลิมพระชนมพรรษา สมเด็จพระนางเจ้าฯ พระบรมราชินี'),
  o('2026-07-28', 'วันเฉลิมพระชนมพรรษา รัชกาลที่ 10'), o('2026-07-29', 'วันอาสาฬหบูชา'), o('2026-07-30', 'วันเข้าพรรษา'),
  o('2026-08-12', 'วันแม่แห่งชาติ'),
  special('2026-09-28', 'วันหยุดราชการ (กรณีพิเศษ) น้ำท่วม กทม. นนทบุรี ปทุมธานี สมุทรปราการ'),
  special('2026-09-29', 'วันหยุดราชการ (กรณีพิเศษ) น้ำท่วม กทม. นนทบุรี ปทุมธานี สมุทรปราการ'),
  o('2026-10-13', 'วันนวมินทรมหาราช'), o('2026-10-23', 'วันปิยมหาราช'),
  o('2026-12-05', 'วันพ่อแห่งชาติ'), sub('2026-12-07', 'วันหยุดชดเชยวันพ่อแห่งชาติ'), o('2026-12-10', 'วันรัฐธรรมนูญ'),
  special('2026-12-16', 'วันหยุดราชการ (กรณีพิเศษ) พระราชพิธีถวายพระเพลิงพระบรมศพ'), o('2026-12-31', 'วันสิ้นปี'),

  // 2027 (2570): the cabinet had not published the civil service calendar when
  // this was written (Dec 2026). These are the fixed dates and the substitute
  // days that follow from the usual rule. Still to be announced, and left out:
  // วันพืชมงคล and a possible substitute for วันอาสาฬหบูชา on 20 July.
  o('2027-01-01', 'วันขึ้นปีใหม่'), o('2027-02-21', 'วันมาฆบูชา'), sub('2027-02-22', 'วันหยุดชดเชยวันมาฆบูชา'),
  o('2027-04-06', 'วันจักรี'), o('2027-04-13', 'วันสงกรานต์'), o('2027-04-14', 'วันสงกรานต์'), o('2027-04-15', 'วันสงกรานต์'),
  o('2027-05-04', 'วันฉัตรมงคล'), o('2027-05-20', 'วันวิสาขบูชา'), o('2027-06-03', 'วันเฉลิมพระชนมพรรษา สมเด็จพระนางเจ้าฯ พระบรมราชินี'),
  o('2027-07-18', 'วันอาสาฬหบูชา'), o('2027-07-19', 'วันเข้าพรรษา'), o('2027-07-28', 'วันเฉลิมพระชนมพรรษา รัชกาลที่ 10'),
  o('2027-08-12', 'วันแม่แห่งชาติ'), o('2027-10-13', 'วันนวมินทรมหาราช'), o('2027-10-23', 'วันปิยมหาราช'), sub('2027-10-25', 'วันหยุดชดเชยวันปิยมหาราช'),
  o('2027-12-05', 'วันพ่อแห่งชาติ'), sub('2027-12-06', 'วันหยุดชดเชยวันพ่อแห่งชาติ'), o('2027-12-10', 'วันรัฐธรรมนูญ'), o('2027-12-31', 'วันสิ้นปี'),
];

// A year the saved list covers is left exactly as the admin has it, so a
// holiday they deleted stays deleted.
export const withBuiltInYears = (saved) => {
  const covered = new Set(saved.map((h) => h.date.slice(0, 4)));
  return [...saved, ...BUILT_IN_HOLIDAYS.filter((h) => !covered.has(h.date.slice(0, 4)))]
    .sort((a, b) => a.date.localeCompare(b.date));
};

export const loadHolidays = () => {
  try {
    const saved = JSON.parse(localStorage.getItem(HOLIDAYS_STORAGE_KEY) || '[]');
    if (Array.isArray(saved)) return withBuiltInYears(saved.filter((h) => h?.date));
  } catch { /* unreadable: use the built-in list */ }
  return withBuiltInYears([]);
};

// Working days from `start` to `end` ('YYYY-MM-DD'), both included.
export const countWorkingDays = (start, end, holidays = []) => {
  const from = Date.parse(`${start}T00:00:00Z`);
  const to = Date.parse(`${end}T00:00:00Z`);
  if (Number.isNaN(from) || Number.isNaN(to)) return 0;
  const off = new Set(holidays.map((h) => h.date));
  let count = 0;
  for (let t = from; t <= to; t += 86400000) {
    const day = new Date(t);
    if (day.getUTCDay() !== 0 && day.getUTCDay() !== 6 && !off.has(day.toISOString().slice(0, 10))) count++;
  }
  return count;
};
