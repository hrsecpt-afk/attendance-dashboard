import React, { useState, useEffect, useMemo, useRef } from 'react';
import { restoreSettingsFromCloud } from './utils/cloudSettings.js';
import { getAppState, readAppStateForUpdate } from './utils/appState.js';
import { currentFiscalYear, fiscalYearOptions } from './utils/fiscalYear.js';
import { loadActivities, withActivities } from './utils/activityDays.js';
import { fetchApprovedDuties, dutyTrips, tripTotals, hoursToDays } from './utils/dutyTrips.js';
import { addEmployeeToRoster, removeEmployeeFromRoster } from './utils/rosterEdits.js';
import { loadRemoved, removedNameKeys } from './utils/removedEmployees.js';
import { writeRosterToCloud, markRosterConfirmed, decideRosterLoad, rosterEditBlockedReason } from './utils/rosterGuard.js';
import { getSupabaseConfig, getMainSupabaseConfig, SUPABASE_CONFIG } from './config/supabaseConfig.js';
import {
  MONTHS_LIST,
  VIEWS,
  createEmptyLeave,
  recalculateAccumulatedLeaves,
  getPositionRank,
  getLocationRank,
  cleanNameForMatch,
  syncEmployeeDetailsWithRaw,
  sortEmployeesByUserListOrder,
  migrateToMonthly,
  expandEmployeesFromCloud,
  serializeEmployeesForCloud,
  safeConfirm,
  safeAlert
} from './utils/leaveDataHelpers.js';
import attendanceRawData from './data/attendance.json';
import OverviewCards from './components/OverviewCards';
import LeaveCharts from './components/LeaveCharts';
import Filters from './components/Filters';
import EmployeeTable from './components/EmployeeTable';
import EmployeeModal from './components/EmployeeModal';
import CSVImporter from './components/CSVImporter';
import OCRImporter from './components/OCRImporter';
import GoogleSheetsImporter from './components/GoogleSheetsImporter';
import LeaveOnlineSystem from './components/LeaveOnlineSystem';
import DutyOutsideSystem from './components/DutyOutsideSystem';
import IndividualReportView from './components/IndividualReportView';
import DailyReportGenerator from './components/DailyReportGenerator';
import { useAuth, makeUniqueUsername } from './context/AuthContext.jsx';
import LoginPage from './components/LoginPage.jsx';
import UserManagement from './components/UserManagement.jsx';
import LeaveSummaryDashboard from './components/LeaveSummaryDashboard';
import IndividualLeaveSummaryReport from './components/IndividualLeaveSummaryReport';
import PersonnelManager from './components/PersonnelManager';
import NotificationBell from './components/NotificationBell';
import MyDashboard from './components/MyDashboard';
import { mergePendingIntoCloud } from './utils/dailyOverridesSync.js';
import { nextEmployeeId } from './utils/employeeIds.js';
const monthsList = MONTHS_LIST;

// ────────────────────────────────────────────────────────────────────────────
// Employee id stability
// ----------------------------------------------------------------------------
// Employees can reach the app through two routes that number them differently:
// the cloud `employees_data` snapshot uses small integer ids, while the
// attendance Supabase project uses uuids. Everything keyed by employee id -
// most importantly the saved daily reports in `daily_overrides` - breaks when
// a reload silently switches routes, so the uuid route is mapped back onto the
// integer ids before the roster reaches the rest of the app.
// ────────────────────────────────────────────────────────────────────────────
const EMPLOYEE_ID_MAP_KEY = 'attendance_dashboard_employee_id_map';

// Remember name → integer id every time the cloud snapshot loads, so the
// fallback route can reproduce exactly the same ids while offline.
const cacheEmployeeIdMap = (employees) => {
  try {
    const map = {};
    employees.forEach(emp => {
      const key = cleanNameForMatch(emp.name);
      if (key && typeof emp.id === 'number') map[key] = emp.id;
    });
    if (Object.keys(map).length > 0) {
      localStorage.setItem(EMPLOYEE_ID_MAP_KEY, JSON.stringify(map));
    }
  } catch (e) {
    console.error('Failed to cache employee id map', e);
  }
};

const loadEmployeeIdMap = () => {
  try {
    const raw = localStorage.getItem(EMPLOYEE_ID_MAP_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
};

// Resolve one Supabase employee to its integer id. Falls back to the bundled
// roster, then to the raw uuid for anyone we genuinely cannot identify - never
// to an id already claimed by someone else in this same batch.
const resolveEmployeeId = (emp, cleanName, idMap, rawEmp, usedIds) => {
  const candidate = idMap[cleanName] ?? (rawEmp ? rawEmp.id : undefined);
  if (typeof candidate === 'number' && !usedIds.has(candidate)) {
    usedIds.add(candidate);
    return candidate;
  }
  return emp.id;
};

// ────────────────────────────────────────────────────────────────────────────
// Enrolling new staff from the face-scan system
// ----------------------------------------------------------------------------
// New employees are registered in the face-scan system first. Anyone who shows
// up there but is missing from the roster is treated as a new hire: added to
// the roster and given a login, so nobody has to be entered twice.
// ────────────────────────────────────────────────────────────────────────────

// Scan-system rows that must never become roster entries: known duplicates of
// people already on the roster, and legacy dummy rows.
const EXCLUDED_SCAN_IDS = new Set([
  '6cafa178-dbf3-40ad-8a08-df4114ce6398', // duplicate of วรรณเพ็ญ ปิ่นประดับ
  '43be2720-90a9-4a43-ab25-eb2ddfb89f4f', // duplicate of ธนัญญา สวัสดี
  '99999999-9999-9999-9999-999999999999',
  '99999999-9999-9999-9999-999999999998',
  '99999999-9999-9999-9999-999999999997',
  '99999999-9999-9999-9999-999999999996',
  '999999', '999998', '999997', '999996'
]);

const EXCLUDED_SCAN_NAMES = new Set([
  'ญาณิศาแสนพลเมือง',
  'รัตนาพรแดนกาไสย',
  'นราทิพย์จาบประโคน'
]);

// The scan system stores "นางสาว ทิพวรรณ แสงสี", and sometimes repeats the title
// ("นางสาว นางสาวฤทัยรัตน์ ..."). The roster writes "นางสาวทิพวรรณ แสงสี".
const NAME_PREFIXES = ['ว่าที่ร้อยตรีหญิง', 'ว่าที่ร้อยตรี', 'ว่าที่ร.ต.', 'นางสาว', 'นาง', 'นาย'];

const tidyScanName = (fullName) => {
  let rest = String(fullName || '').replace(/\s+/g, ' ').trim();
  let prefix = '';
  let stripped = true;
  while (stripped) {
    stripped = false;
    for (const p of NAME_PREFIXES) {
      if (rest.startsWith(p)) {
        if (!prefix) prefix = p;
        rest = rest.slice(p.length).trimStart();
        stripped = true;
        break;
      }
    }
  }
  return `${prefix}${rest}`.trim();
};

// The scan system's `department` is a functional unit ("ฝ่ายบริหารงบประมาณ"), not
// the workplace the reports group by. The scan logs do carry the real workplace in
// `detected_location_name`, spelled slightly differently from the roster.
const SCAN_LOCATION_ALIASES = {
  'หน่วยบริการเมือง': 'หน่วยฯเมืองปทุม',
  'โรงพยาบาลปทุมธานี': 'รพ.ปทุมธานี',
  'โรงพยาบาลธรรมศาสตร์': 'รพ.ธรรมศาสตร์ฯ'
};

const scanLocationToRoster = (scanName) => {
  const raw = String(scanName || '').trim();
  // "นอกสถานศึกษา" is a scan taken off-site, not somebody's posting.
  if (!raw || raw === 'นอกสถานศึกษา') return null;
  if (SCAN_LOCATION_ALIASES[raw]) return SCAN_LOCATION_ALIASES[raw];
  if (raw.startsWith('ศูนย์การศึกษาพิเศษ')) return 'ศูนย์การศึกษาพิเศษฯ';
  if (raw.startsWith('หน่วยบริการ')) return `หน่วยฯ${raw.slice('หน่วยบริการ'.length).trim()}`;
  if (raw.startsWith('โรงพยาบาล')) return `รพ.${raw.slice('โรงพยาบาล'.length).trim()}`;
  return raw; // schools are written the same way in both systems
};

// Where each of these people actually scans in, as scanEmployeeId → roster location.
// Whoever they scan with most often wins.
const fetchScanWorkLocations = async (cfg, scanIds) => {
  const resolved = new Map();
  if (!scanIds.length) return resolved;

  try {
    const idList = scanIds.map(id => `"${id}"`).join(',');
    const headers = { apikey: cfg.key, Authorization: `Bearer ${cfg.key}` };
    const base =
      `${cfg.url}/rest/v1/attendance_logs` +
      `?select=employee_id,detected_location_name&employee_id=in.(${idList})`;

    // Six months of scans is plenty to tell where somebody works, and it stops this read from
    // growing with the table forever. The ordering matters as much as the window: `limit` on
    // its own returned an arbitrary 2000 rows, so a long-serving employee could be judged on
    // where they scanned years ago. Newest-first makes the cap mean "the most recent 2000".
    const since = new Date();
    since.setMonth(since.getMonth() - 6);
    const sinceStr = since.toISOString().slice(0, 10);

    let res = await fetch(
      `${base}&work_date=gte.${sinceStr}&order=work_date.desc&limit=2000`, { headers }
    );
    // The scan system owns this table and has changed its columns before. If `work_date` is not
    // there, fall back to the unfiltered read rather than silently resolving nobody's location.
    if (!res.ok && res.status === 400) {
      res = await fetch(`${base}&limit=2000`, { headers });
    }
    if (!res.ok) return resolved;

    const tally = new Map();
    (await res.json()).forEach(row => {
      const location = scanLocationToRoster(row.detected_location_name);
      if (!location) return;
      const key = String(row.employee_id);
      if (!tally.has(key)) tally.set(key, new Map());
      const counts = tally.get(key);
      counts.set(location, (counts.get(location) || 0) + 1);
    });

    tally.forEach((counts, empId) => {
      const [best] = [...counts.entries()].sort((a, b) => b[1] - a[1]);
      if (best) resolved.set(empId, best[0]);
    });
  } catch (e) {
    console.error('Failed to read work locations from the scan logs', e);
  }
  return resolved;
};

const buildEmptyLeaveYear = () => {
  const leaves = { all: createEmptyLeave(30) };
  MONTHS_LIST.forEach(({ key }) => {
    if (key !== 'all') leaves[key] = createEmptyLeave(30);
  });
  return leaves;
};

// Everyone in the scan system who is not on the roster yet, as roster records.
// `alreadyEnrolled` carries names added earlier in this session, so a refresh
// that races the cloud write cannot enrol the same person twice. `users` is
// there so an id a login still points at is never handed to someone new.
// `removedNames`: people an admin took off the roster, who stay off it.
const buildNewEmployeesFromScan = (scanEmployees, roster, alreadyEnrolled, users, removedNames) => {
  const known = new Set(roster.map(e => cleanNameForMatch(e.name)));
  let nextId = nextEmployeeId(roster, users) - 1;

  const added = [];
  (scanEmployees || []).forEach(scanEmp => {
    if (EXCLUDED_SCAN_IDS.has(String(scanEmp.id))) return;
    const name = tidyScanName(scanEmp.full_name);
    const key = cleanNameForMatch(name);
    if (!key || known.has(key) || alreadyEnrolled.has(key) || removedNames.has(key) || EXCLUDED_SCAN_NAMES.has(key)) return;

    known.add(key);
    alreadyEnrolled.add(key);
    nextId += 1;
    added.push({
      id: nextId,
      name,
      position: scanEmp.position || '',
      // Filled in from the scan logs by the caller; the centre is the fallback for
      // someone who has not scanned anywhere yet.
      location: scanEmp.location || 'ศูนย์การศึกษาพิเศษฯ',
      scanId: String(scanEmp.id),
      sortIndex: 999,
      leaves: buildEmptyLeaveYear()
    });
  });
  return added;
};

// One login per newly enrolled employee, matching the convention the manual
// "create accounts" tool already uses: user_<id> / 1234.
const buildUsersForEmployees = (newEmployees, existingUsers) => {
  const takenNames = new Set((existingUsers || []).map(u => String(u.username).toLowerCase()));
  const linkedEmployees = new Set((existingUsers || []).map(u => String(u.employeeId)));

  return newEmployees
    .filter(emp => !linkedEmployees.has(String(emp.id)))
    .map((emp, index) => ({
      id: Date.now() + index,
      username: makeUniqueUsername(emp.id, takenNames),
      password: '1234',
      role: 'user',
      displayName: emp.name,
      employeeId: emp.id
    }));
};

function App() {
  const { currentUser, logout, users, usersLoaded, updateUsers, updateProfile } = useAuth();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isInitialLoadCompleted, setIsInitialLoadCompleted] = useState(false);
  const [selectedYear, setSelectedYear] = useState(() => currentFiscalYear());

  const [employeesData, setEmployeesData] = useState(() => {
    // Supabase is the source of truth. This bundled dataset is only a
    // temporary first-paint fallback while the remote data is loading.
    return sortEmployeesByUserListOrder(migrateToMonthly(attendanceRawData));
  });

  // ── Deep-link: อ่าน ?view= จาก URL เพื่อนำทางอัตโนมัติ (สำหรับลิ้ง Telegram)
  const [activeView, setActiveView] = useState(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const v = params.get('view');
      if (v === 'duty') return VIEWS.OUT_OF_OFFICE;
      if (v === 'leave') return VIEWS.LEAVE_SYSTEM;
    } catch {}
    return VIEWS.DASHBOARD;
  });
  const [activeMonth, setActiveMonth] = useState('all');
  // Bumped whenever daily_overrides are refreshed from the cloud, to force
  // views that read them from localStorage to recompute.
  const [overridesVersion, setOverridesVersion] = useState(0);
  // Shown on screen when the roster could not be loaded from the cloud, so a
  // page that refuses to save says why instead of failing silently.
  const [rosterLoadError, setRosterLoadError] = useState('');
  const [manualMonthlyOverrides, setManualMonthlyOverrides] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('attendance_dashboard_manual_monthly_overrides') || '{}');
    } catch {
      return {};
    }
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedPosition, setSelectedPosition] = useState('');
  const [selectedLocation, setSelectedLocation] = useState('');
  const [sortBy, setSortBy] = useState('id');
  const [selectedEmployee, setSelectedEmployee] = useState(null);
  const [theme, setTheme] = useState('dark');
  const [importMode, setImportMode] = useState('csv');

  // Add Employee Form States
  const [showAddForm, setShowAddForm] = useState(false);
  const [newEmpName, setNewEmpName] = useState('');
  const [newEmpPos, setNewEmpPos] = useState('');
  const [newEmpLoc, setNewEmpLoc] = useState('');

  // Profile settings states
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  const [profileUsername, setProfileUsername] = useState('');
  const [profilePassword, setProfilePassword] = useState('');
  const [profileDisplayName, setProfileDisplayName] = useState('');
  const [profileError, setProfileError] = useState('');
  const [profileSuccess, setProfileSuccess] = useState('');

  useEffect(() => {
    if (isProfileModalOpen && currentUser) {
      const entry = users.find(u => u.id === currentUser.id);
      setProfileUsername(currentUser.username || '');
      setProfilePassword(entry ? entry.password : '');
      setProfileDisplayName(currentUser.displayName || '');
      setProfileError('');
      setProfileSuccess('');
    }
  }, [isProfileModalOpen, currentUser, users]);

  const handleSaveProfileSettings = (e) => {
    e.preventDefault();
    setProfileError('');
    setProfileSuccess('');

    if (!profileUsername.trim()) return setProfileError('โปรดระบุชื่อผู้ใช้');
    if (!profilePassword.trim()) return setProfileError('โปรดระบุรหัสผ่าน');
    if (profilePassword.length < 4) return setProfileError('รหัสผ่านต้องมีความยาวอย่างน้อย 4 ตัวอักษร');

    const duplicate = users.find(
      u => u.username.toLowerCase() === profileUsername.trim().toLowerCase() && u.id !== currentUser.id
    );
    if (duplicate) return setProfileError('ชื่อผู้ใช้นี้ถูกใช้งานแล้ว');

    try {
      updateProfile(currentUser.id, profileUsername.trim(), profilePassword.trim(), profileDisplayName.trim());
      setProfileSuccess('💾 บันทึกการเปลี่ยนแปลงเรียบร้อยแล้ว!');
      setTimeout(() => setIsProfileModalOpen(false), 800);
    } catch (err) {
      setProfileError(`ล้มเหลว: ${err.message}`);
    }
  };

  // Auto-save and Cloud Sync when employeesData changes
  useEffect(() => {
    // Cloud Sync to Supabase (only after initial load has finished)
    if (!isInitialLoadCompleted) return;

    const syncToCloud = async () => {
      if (!employeesData || employeesData.length === 0) return;
      const serialized = serializeEmployeesForCloud(employeesData);
      // Skip if this exact snapshot is the one we just restored from the cloud.
      if (serialized === lastCloudSnapshotRef.current) return;
      const ok = await writeRosterToCloud(serialized);
      if (ok) {
        lastCloudSnapshotRef.current = serialized;
        cacheEmployeeIdMap(employeesData);
        console.log("☁️ Synced employeesData to Supabase Cloud");
      }
    };

    const timer = setTimeout(syncToCloud, 2000);
    return () => clearTimeout(timer);
  }, [employeesData, selectedYear, isInitialLoadCompleted]);

  useEffect(() => {
    const configKey = 'attendance_dashboard_supabase_config';
    const current = localStorage.getItem(configKey);
    const secondaryCfg = SUPABASE_CONFIG?.secondary || getSupabaseConfig();
    const targetUrl = secondaryCfg.url;
    const targetKey = secondaryCfg.key;

    let needsUpdate = false;
    try {
      if (!current) {
        needsUpdate = true;
      } else {
        const parsed = JSON.parse(current);
        if (!parsed.url || !parsed.key || parsed.url.includes('obxgfqztkbmoqyicjjuk')) {
          needsUpdate = true;
        }
      }
    } catch {
      needsUpdate = true;
    }

    if (needsUpdate) {
      try {
        localStorage.setItem(configKey, JSON.stringify({
          url: targetUrl,
          key: targetKey
        }));
      } catch (e) {
        console.warn("localStorage.setItem failed for supabase config:", e);
      }
    }
  }, []);

  // Tracks the last cloud snapshot strings we applied, so a refresh that finds
  // unchanged cloud data can skip redundant re-renders / re-uploads.
  const lastCloudSnapshotRef = useRef(null);
  const lastOverridesSnapshotRef = useRef(null);
  const localOverridesDirtyRef = useRef(false);
  // Names enrolled from the scan system this session, so a refresh that races the
  // cloud write cannot add the same person a second time.
  const enrolledScanNamesRef = useRef(new Set());
  // The load effect runs once; reach the user list and its setter through refs so
  // the effect does not re-subscribe every render.
  const usersRef = useRef(users);
  const updateUsersRef = useRef(updateUsers);
  // New hires are only enrolled once the full account list has arrived: until
  // then `users` is this browser's cache (empty on a new browser), and ids that
  // existing logins point at would look free.
  const usersLoadedRef = useRef(usersLoaded);
  const refreshRosterRef = useRef(null);
  useEffect(() => {
    usersRef.current = users;
    updateUsersRef.current = updateUsers;
    usersLoadedRef.current = usersLoaded;
  }, [users, updateUsers, usersLoaded]);
  // Enrolment skipped while the accounts were loading happens as soon as they are in.
  useEffect(() => {
    if (usersLoaded) refreshRosterRef.current?.();
  }, [usersLoaded]);

  // Fetch employees and balances from Supabase on mount AND whenever the tab
  // becomes visible / focused again, so mobile and desktop stay in sync without
  // a manual page refresh. We deliberately do NOT poll on an interval: refreshing
  // only on visibility/focus avoids clobbering edits the user is actively making
  // (an active tab is already visible, so no refresh fires mid-edit).
  useEffect(() => {
    let lastFetchTs = 0;

    const fetchEmployeesFromSupabase = async () => {
      const configKey = 'attendance_dashboard_supabase_config';
      const saved = localStorage.getItem(configKey);
      let cfg = null;
      try {
        if (saved) cfg = JSON.parse(saved);
      } catch {}

      try {
        // 1. Fetch employees. Only the five columns the roster is actually built
        // from — `select=*` also dragged down the face-scan system's own columns
        // (photo paths, embeddings, timestamps) that this app never reads.
        let dbEmps = [];
        if (cfg?.url && cfg?.key) {
          try {
            const empHeaders = { 'apikey': cfg.key, 'Authorization': `Bearer ${cfg.key}` };
            const empUrl = `${cfg.url}/rest/v1/employees`;
            let empRes = await fetch(
              `${empUrl}?select=id,full_name,position,department,location`, { headers: empHeaders }
            );
            // That table belongs to the scan system and has changed shape before, so
            // a missing column must not take the whole roster down with it.
            if (!empRes.ok && empRes.status === 400) {
              empRes = await fetch(`${empUrl}?select=*`, { headers: empHeaders });
            }
            if (empRes.ok) {
              const resData = await empRes.json();
              if (Array.isArray(resData)) dbEmps = resData;
            }
          } catch (scanErr) {
            console.warn("Scan system employees fetch skipped or failed", scanErr);
          }

          // If direct employees table is not accessible (or returned empty),
          // extract all active employees directly from attendance_logs with their location
          if (!dbEmps || dbEmps.length === 0) {
            try {
              const empHeaders = { 'apikey': cfg.key, 'Authorization': `Bearer ${cfg.key}` };
              const logRes = await fetch(
                `${cfg.url}/rest/v1/attendance_logs?select=employee_id,detected_location_name,work_date,employees(id,full_name,position,department)&order=work_date.desc&limit=2500`,
                { headers: empHeaders }
              );
              if (logRes.ok) {
                const logs = await logRes.json();
                if (Array.isArray(logs)) {
                  const empMap = new Map();
                  logs.forEach(row => {
                    if (row.employees && row.employees.id && row.employees.full_name) {
                      if (!empMap.has(row.employees.id)) {
                        empMap.set(row.employees.id, {
                          id: row.employees.id,
                          full_name: row.employees.full_name,
                          position: row.employees.position || '',
                          department: row.employees.department || '',
                          location: scanLocationToRoster(row.detected_location_name) || 'ศูนย์การศึกษาพิเศษฯ'
                        });
                      }
                    }
                  });
                  dbEmps = Array.from(empMap.values());
                }
              }
            } catch (logErr) {
              console.warn("Scan system attendance_logs fetch skipped or failed", logErr);
            }
          }
        }

        // Defensive: drop any legacy dummy system rows if they ever got created.
        dbEmps = dbEmps.filter(emp =>
          String(emp.id) !== '99999999-9999-9999-9999-999999999999' && emp.id !== 999999 &&
          String(emp.id) !== '99999999-9999-9999-9999-999999999998' && emp.id !== 999998 &&
          String(emp.id) !== '99999999-9999-9999-9999-999999999997' && emp.id !== 999997 &&
          String(emp.id) !== '99999999-9999-9999-9999-999999999996' && emp.id !== 999996
        );

        // ─── Restore cloud-synced app state from the app_state key-value table ───
        // Daily overrides (independent of employee data).
        const cloudOverrides = await getAppState('daily_overrides');
        const localOverrides = localStorage.getItem('attendance_dashboard_daily_overrides');
        if (localOverridesDirtyRef.current && cloudOverrides === localOverrides) {
          localOverridesDirtyRef.current = false;
          lastOverridesSnapshotRef.current = cloudOverrides;
        }
        if (
          cloudOverrides &&
          cloudOverrides !== lastOverridesSnapshotRef.current &&
          !(localOverridesDirtyRef.current && cloudOverrides !== localOverrides)
        ) {
          try {
            JSON.parse(cloudOverrides); // validate before storing
            // Days saved here that have not reached the cloud yet stay on top.
            localStorage.setItem('attendance_dashboard_daily_overrides', mergePendingIntoCloud(cloudOverrides));
            lastOverridesSnapshotRef.current = cloudOverrides;
            setOverridesVersion(v => v + 1);
            console.log("☁️ Restored daily_overrides from Supabase Cloud Sync");
          } catch (e) {
            console.error("Failed to parse Cloud Synced daily_overrides", e);
          }
        }

        // Full employee snapshot, if one has been synced to the cloud.
        // A failed read is reported as such, not as "no roster": treating it as
        // an empty cloud is what used to rebuild the roster from scan data and
        // write that over the real one.
        let restoredCloudState = false;
        const cloudRead = await readAppStateForUpdate('employees_data');
        const { source: rosterSource, rows: cloudRows } = decideRosterLoad(cloudRead);
        const cloudEmployees = cloudRead.value;
        if (rosterSource === 'keep') {
          console.error('อ่านรายชื่อบุคลากรจากคลาวด์ไม่สำเร็จ — คงรายชื่อเดิมไว้ ไม่สร้างใหม่จากระบบสแกน และจะลองใหม่ในรอบถัดไป');
          setRosterLoadError('⚠️ โหลดรายชื่อบุคลากรจากระบบคลาวด์ไม่สำเร็จ — ระหว่างนี้จะบันทึกรายงานหรือแก้ไขบุคลากรไม่ได้ กรุณาตรวจสอบอินเทอร์เน็ตแล้วรีเฟรชหน้า');
          return;
        }
        if (rosterSource === 'corrupt') {
          console.error('employees_data ในคลาวด์ไม่ใช่รายชื่อที่อ่านได้ — ไม่เขียนทับ');
          setRosterLoadError('⛔ ข้อมูลรายชื่อบุคลากรบนคลาวด์อ่านไม่ได้ (employees_data เสีย) — ระบบจะไม่เขียนทับ กรุณาแจ้งผู้ดูแลระบบให้กู้คืนจากสำรอง');
          return;
        }
        if (rosterSource === 'cloud') {
          if (cloudEmployees === lastCloudSnapshotRef.current) {
            restoredCloudState = true;
            markRosterConfirmed();
            setRosterLoadError('');
          } else {
            try {
              // Months the snapshot left out are put back here, at the one
              // point the cloud copy enters the app, so nothing downstream has
              // to know the stored form is abbreviated.
              const parsed = expandEmployeesFromCloud(cloudRows);
              if (Array.isArray(parsed) && parsed.length > 0) {
                markRosterConfirmed();
                setRosterLoadError('');
                // Anyone registered for face-scan but missing from the cloud
                // roster is a new hire - enrol them and give them a login.
                // Without the list of removed people nobody is enrolled this
                // time: they would come back. The next refresh tries again.
                const removedNames = await loadRemoved().then(removedNameKeys).catch(e => {
                  console.error('Skipping automatic enrolment', e);
                  return null;
                });
                const newHires = (dbEmps && dbEmps.length > 0 && usersLoadedRef.current && removedNames) ? buildNewEmployeesFromScan(
                  dbEmps, parsed, enrolledScanNamesRef.current, usersRef.current, removedNames
                ) : [];

                if (newHires.length > 0 && cfg?.url && cfg?.key) {
                  // Give them the workplace they actually scan in at, not the
                  // functional unit the scan system stores as `department`.
                  const locations = await fetchScanWorkLocations(
                    cfg, newHires.map(e => e.scanId)
                  );
                  newHires.forEach(emp => {
                    const scanned = locations.get(emp.scanId);
                    if (scanned) emp.location = scanned;
                    delete emp.scanId;
                  });
                }

                const roster = newHires.length > 0 ? [...parsed, ...newHires] : parsed;
                const sortedRoster = sortEmployeesByUserListOrder(syncEmployeeDetailsWithRaw(roster));

                setEmployeesData(sortedRoster);
                const newSerialized = serializeEmployeesForCloud(sortedRoster);
                lastCloudSnapshotRef.current = newSerialized;
                cacheEmployeeIdMap(sortedRoster);
                console.log("☁️ Restored employeesData from Supabase Cloud Sync");

                if (newHires.length > 0) {
                  // Push to Main Supabase Cloud app_state immediately
                  writeRosterToCloud(newSerialized).catch(e =>
                    console.error("Failed to sync new hires to app_state", e)
                  );

                  // Push to Main Supabase tables immediately
                  const mainCfg = getMainSupabaseConfig();
                  if (mainCfg?.url && mainCfg?.key) {
                    fetch(`${mainCfg.url}/rest/v1/employees`, {
                      method: 'POST',
                      headers: {
                        'Content-Type': 'application/json',
                        'apikey': mainCfg.key,
                        'Authorization': `Bearer ${mainCfg.key}`,
                        'Prefer': 'resolution=merge-duplicates'
                      },
                      body: JSON.stringify(newHires.map(h => ({
                        id: h.id,
                        full_name: h.name,
                        position: h.position || 'พนักงานราชการ',
                        location: h.location || 'ศูนย์การศึกษาพิเศษฯ'
                      })))
                    }).catch(e => console.error("Failed to insert new hires to Main Supabase", e));

                    fetch(`${mainCfg.url}/rest/v1/leave_balances`, {
                      method: 'POST',
                      headers: {
                        'Content-Type': 'application/json',
                        'apikey': mainCfg.key,
                        'Authorization': `Bearer ${mainCfg.key}`,
                        'Prefer': 'resolution=merge-duplicates'
                      },
                      body: JSON.stringify(newHires.map(h => ({
                        employee_id: h.id,
                        sick_remaining: 30,
                        personal_remaining: 45,
                        maternity_remaining: 90,
                        vacation_remaining: 30,
                        ordination_remaining: 120
                      })))
                    }).catch(e => console.error("Failed to insert leave balances for new hires", e));
                  }

                  const newAccounts = buildUsersForEmployees(newHires, usersRef.current);
                  if (newAccounts.length > 0) {
                    updateUsersRef.current([...usersRef.current, ...newAccounts]);
                  }
                  console.log(
                    `👥 เพิ่มบุคลากรใหม่จากระบบสแกนหน้า ${newHires.length} คน ` +
                    `(${newHires.map(e => e.name).join(', ')}) ` +
                    `และสร้างบัญชีผู้ใช้ ${newAccounts.length} บัญชี`
                  );
                }
                restoredCloudState = true;
              }
            } catch (e) {
              console.error("Failed to parse Cloud Synced employeesData", e);
            }
          }
        }

        if (restoredCloudState) return;
        // The cloud has a roster we could not use (unreadable). Rebuilding one
        // from scan data and saving it would destroy it - leave it alone.
        if (rosterSource !== 'seed') return;
        
        // Filter out duplicate employees (วรรณเพ็ญ, ธนัญญา) to keep only the active ones in use
        const duplicateIdsToExclude = new Set([
          '6cafa178-dbf3-40ad-8a08-df4114ce6398', // duplicate of วรรณเพ็ญ ปิ่นประดับ
          '43be2720-90a9-4a43-ab25-eb2ddfb89f4f'  // duplicate of ธนัญญา สวัสดี
        ]);
        dbEmps = dbEmps.filter(emp => !duplicateIdsToExclude.has(emp.id));

        // 2. Fetch leave balances (resilient fetch)
        let dbBals = [];
        if (cfg?.url && cfg?.key) {
          try {
            const empHeaders = { 'apikey': cfg.key, 'Authorization': `Bearer ${cfg.key}` };
            const balUrl = `${cfg.url}/rest/v1/leave_balances`;
            const balCols = 'employee_id,sick_remaining,personal_remaining,' +
              'maternity_remaining,vacation_remaining,ordination_remaining';
            let balRes = await fetch(`${balUrl}?select=${balCols}`, { headers: empHeaders });
            if (!balRes.ok && balRes.status === 400) {
              balRes = await fetch(`${balUrl}?select=*`, { headers: empHeaders });
            }
            if (balRes.ok) {
              dbBals = await balRes.json();
            }
          } catch (e) {
            console.error("Resilient fetch: leave_balances table not available", e);
          }
        }

        const balMap = {};
        dbBals.forEach(b => {
          balMap[b.employee_id] = b;
        });

        if (dbEmps && dbEmps.length > 0) {
          // Supabase-only mode: do not read browser-local employee snapshots.
          // The id map is the one exception - it carries no leave data, only the
          // name → integer id numbering the rest of the app is keyed by.
          const idMap = loadEmployeeIdMap();
          const usedIds = new Set();
          const mergedData = dbEmps.map(emp => {
            const bal = balMap[emp.id] || {};
            const cleanDbName = cleanNameForMatch(emp.full_name);

            // Build the app's monthly leave shape from Supabase rows.
            const leavesByMonth = {
              all: {
                sick: { count: 0, days: 30 - (bal.sick_remaining ?? 30) },
                personal: { count: 0, days: 45 - (bal.personal_remaining ?? 45) },
                maternity: { count: 0, days: 90 - (bal.maternity_remaining ?? 90) },
                vacation: { count: 0, days: 30 - (bal.vacation_remaining ?? 30), remaining: bal.vacation_remaining ?? 30 },
                ordination: { count: 0, days: 120 - (bal.ordination_remaining ?? 120) },
                absent: 0,
                wifeAssist: { count: 0, days: 0 },
                military: { count: 0, days: 0 },
                study: { count: 0, days: 0 },
                work: { count: 0, days: 0 },
                follow: { count: 0, days: 0 },
                rehab: { count: 0, days: 0 },
                total: { count: 0, days: 0 },
                late: { count: 0, days: 0 },
                outOfArea: { count: 0, hours: 0, days: 0 }
              }
            };

            const months = [
              'january', 'february', 'march', 'april', 'may', 'june',
              'july', 'august', 'september', 'october', 'november', 'december'
            ];
            
            months.forEach(m => {
              leavesByMonth[m] = {
                sick: { count: 0, days: 0 },
                vacation: { count: 0, days: 0, remaining: bal.vacation_remaining ?? 30 },
                personal: { count: 0, days: 0 },
                absent: 0,
                maternity: { count: 0, days: 0 },
                wifeAssist: { count: 0, days: 0 },
                ordination: { count: 0, days: 0 },
                military: { count: 0, days: 0 },
                study: { count: 0, days: 0 },
                work: { count: 0, days: 0 },
                follow: { count: 0, days: 0 },
                rehab: { count: 0, days: 0 },
                total: { count: 0, days: 0 },
                late: { count: 0, days: 0 },
                outOfArea: { count: 0, hours: 0, days: 0 }
              };
            });

            const rawEmp = attendanceRawData.find(r => cleanNameForMatch(r.name) === cleanDbName);

            return {
              id: resolveEmployeeId(emp, cleanDbName, idMap, rawEmp, usedIds),
              name: emp.full_name || (rawEmp ? rawEmp.name : ''),
              position: emp.position || (rawEmp ? rawEmp.position : ''),
              location: emp.department || emp.location || (rawEmp ? rawEmp.location : 'ศูนย์การศึกษาพิเศษฯ'),
              sortIndex: rawEmp ? rawEmp.id : 999,
              leaves: leavesByMonth
            };
          });

          // The cloud genuinely has no roster yet, so this one seeds it.
          markRosterConfirmed();
          setRosterLoadError('');
          setEmployeesData(sortEmployeesByUserListOrder(mergedData));
        }
      } catch (err) {
        console.error("Failed to sync employees from Supabase on mount", err);
      } finally {
        setIsInitialLoadCompleted(true);
      }
    };

    // Refresh when the tab becomes visible / regains focus, throttled so that
    // ordinary alt-tabbing does not re-read the roster. Three seconds was far
    // too eager: somebody switching between this tab and their email all morning
    // paid for a fresh copy of everything each time. The roster does not change
    // on that timescale, and an actual edit still refreshes immediately on the
    // device that made it.
    const REFRESH_INTERVAL_MS = 5 * 60 * 1000;
    const maybeRefresh = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastFetchTs < REFRESH_INTERVAL_MS) return;
      lastFetchTs = now;
      fetchEmployeesFromSupabase();
      restoreSettingsFromCloud();
    };

    refreshRosterRef.current = fetchEmployeesFromSupabase;

    // Initial load
    lastFetchTs = Date.now();
    fetchEmployeesFromSupabase();

    document.addEventListener('visibilitychange', maybeRefresh);
    window.addEventListener('focus', maybeRefresh);
    return () => {
      document.removeEventListener('visibilitychange', maybeRefresh);
      window.removeEventListener('focus', maybeRefresh);
    };
  }, []);

  useEffect(() => {
    document.body.classList.toggle('light-theme', theme === 'light');
  }, [theme]);

  // Redirect regular teachers to MY_DASHBOARD if they have no access to admin views
  // The director only gets the approval views (leave + out-of-office)
  useEffect(() => {
    if (currentUser && currentUser.role === 'user') {
      const allowed = [VIEWS.MY_DASHBOARD, VIEWS.LEAVE_SYSTEM, VIEWS.OUT_OF_OFFICE];
      if (!allowed.includes(activeView)) {
        setActiveView(VIEWS.MY_DASHBOARD);
      }
    } else if (currentUser && currentUser.role === 'director') {
      const allowed = [VIEWS.LEAVE_SYSTEM, VIEWS.OUT_OF_OFFICE];
      if (!allowed.includes(activeView)) {
        setActiveView(VIEWS.LEAVE_SYSTEM);
      }
    }
  }, [currentUser, activeView]);

  // Synchronize year changes to avoid race conditions
  const handleYearChange = (newYear) => {
    setSelectedYear(newYear);
  };

  const positionsList = Array.from(new Set(employeesData.map(emp => emp.position))).filter(Boolean).sort();
  const locationsList = Array.from(new Set(employeesData.map(emp => emp.location))).filter(Boolean).sort();

  const handleAddEmployee = async (e) => {
    e.preventDefault();
    if (!newEmpName.trim()) {
      alert('โปรดระบุชื่อ-นามสกุล');
      return;
    }
    const blockedReason = rosterEditBlockedReason({ needsUsers: true, usersLoaded });
    if (blockedReason) {
      safeAlert(`⚠️ ${blockedReason}`);
      return;
    }

    try {
      const { roster } = await addEmployeeToRoster({
        details: {
          name: newEmpName.trim(),
          position: newEmpPos.trim() || 'ครู',
          location: newEmpLoc.trim() || 'ศูนย์การศึกษาพิเศษฯ'
        },
        roster: employeesData,
        users
      });
      setEmployeesData(roster);
    } catch (e) {
      console.error('Failed to add employee', e);
      safeAlert(`❌ ยังไม่ได้เพิ่มบุคลากร: ${e.message}`);
      return;
    }

    setNewEmpName('');
    setNewEmpPos('');
    setNewEmpLoc('');
    setShowAddForm(false);
    safeAlert('✅ เพิ่มบุคลากรใหม่เรียบร้อยแล้ว!');
  };

  const handleDeleteEmployee = async (empId) => {
    const emp = employeesData.find(e => e.id === empId);
    if (!emp) return;
    const blockedReason = rosterEditBlockedReason();
    if (blockedReason) {
      safeAlert(`⚠️ ${blockedReason}`);
      return;
    }

    if (!safeConfirm(`🚨 ยืนยันการลบคุณ "${emp.name}" ออกจากระบบ? ข้อมูลการปฏิบัติราชการและสถิติทั้งหมดจะหายไปถาวร!`)) {
      return;
    }

    try {
      setEmployeesData(await removeEmployeeFromRoster({ employee: emp, roster: employeesData }));
    } catch (e) {
      console.error('Failed to remove employee', e);
      safeAlert(`❌ ยังไม่ได้ลบบุคลากร: ${e.message}`);
      return;
    }
    safeAlert('🗑️ ลบข้อมูลบุคลากรเรียบร้อยแล้ว!');
  };

  const handleImportData = (newData) => {
    const blockedReason = rosterEditBlockedReason();
    if (blockedReason) {
      safeAlert(`⚠️ ${blockedReason}`);
      return;
    }
    // ถ้าข้อมูลที่นำเข้ามีโครงสร้างรายเดือนครบแล้ว (จาก GoogleSheetsImporter)
    // ให้ใช้ migrateToMonthly โดยตรงเสมอ ไม่ว่า activeMonth จะเป็นเดือนไหน
    const hasFullMonthlyStructure = newData.length > 0 &&
      newData[0].leaves &&
      newData[0].leaves.all !== undefined &&
      newData[0].leaves.january !== undefined;

    if (activeMonth === 'all' || hasFullMonthlyStructure) {
      setEmployeesData(migrateToMonthly(newData));
    } else {
      setEmployeesData(prev => prev.map(oldEmp => {
        const imported = newData.find(n => n.name === oldEmp.name);
        if (imported) {
          const newLeaves = { ...oldEmp.leaves, [activeMonth]: imported.leaves };
          newLeaves.all = recalculateAccumulatedLeaves(newLeaves);
          return { ...oldEmp, leaves: newLeaves };
        }
        return oldEmp;
      }));
    }
    handleClearFilters();
  };

  const handleUpdateEmployee = (updatedEmpForActiveMonth) => {
    const blockedReason = rosterEditBlockedReason();
    if (blockedReason) {
      safeAlert(`⚠️ ${blockedReason}`);
      return;
    }
    const nextEmployeesData = employeesData.map(emp => {
      if (emp.id === updatedEmpForActiveMonth.id) {
        const newLeaves = { ...emp.leaves, [activeMonth]: updatedEmpForActiveMonth.leaves };
        newLeaves.all = recalculateAccumulatedLeaves(newLeaves);
        return { 
          ...emp, 
          name: updatedEmpForActiveMonth.name,
          position: updatedEmpForActiveMonth.position,
          location: updatedEmpForActiveMonth.location,
          manualMonthlyEdits: {
            ...(emp.manualMonthlyEdits || {}),
            [activeMonth]: Date.now()
          },
          leaves: newLeaves 
        };
      }
      return emp;
    });

    setEmployeesData(nextEmployeesData);

    if (activeMonth !== 'all') {
      setManualMonthlyOverrides(prev => {
        const nextOverrides = {
          ...prev,
          [`${selectedYear}:${activeMonth}:${updatedEmpForActiveMonth.id}`]: {
            leaves: updatedEmpForActiveMonth.leaves,
            updatedAt: Date.now()
          }
        };
        localStorage.setItem('attendance_dashboard_manual_monthly_overrides', JSON.stringify(nextOverrides));
        return nextOverrides;
      });
    }

    const serialized = serializeEmployeesForCloud(nextEmployeesData);
    writeRosterToCloud(serialized).then(ok => {
      if (ok) {
        lastCloudSnapshotRef.current = serialized;
      }
    }).catch(err => console.error('Immediate employees_data sync failed in handleUpdateEmployee', err));

    // Sync changes to Main Supabase table if present
    try {
      const mainCfg = getMainSupabaseConfig();
      if (mainCfg && mainCfg.url && mainCfg.key) {
        fetch(`${mainCfg.url}/rest/v1/employees?id=eq.${updatedEmpForActiveMonth.id}`, {
          method: 'PATCH',
          headers: { 
            'Content-Type': 'application/json', 
            'apikey': mainCfg.key, 
            'Authorization': `Bearer ${mainCfg.key}` 
          },
          body: JSON.stringify({ 
            full_name: updatedEmpForActiveMonth.name, 
            position: updatedEmpForActiveMonth.position, 
            location: updatedEmpForActiveMonth.location 
          })
        }).catch(err => console.error('Main Supabase patch failed in handleUpdateEmployee', err));
      }
    } catch (err) {
      console.error('Failed to sync Main Supabase in handleUpdateEmployee', err);
    }
  };

  const handleResetDatabase = () => {
    if (currentUser?.role !== 'admin') return;
    const mode = window.confirm(
      "⚠️ คุณต้องการรีเซ็ตข้อมูลแบบใด?\n\n" +
      "• กด [ตกลง / OK] เพื่อ: รีเซ็ตสถิติการขาดลามาสายของทุกคนเป็น 0 (เก็บรายชื่อ, บัญชีผู้ใช้ และรหัสผ่านไว้)\n" +
      "• กด [ยกเลิก / Cancel] เพื่อ: รีเซ็ตระบบทั้งหมดกลับเป็นค่าเริ่มต้นตัวอย่าง (รายชื่อที่เพิ่มใหม่จะหายทั้งหมด)"
    );
    
    if (mode) {
      // Mode 1: Keep employees and users, reset leaves to 0
      setEmployeesData(prev => prev.map(emp => {
        const currentVacationLimit = emp.leaves?.all?.vacation?.remaining ?? 30;
        return {
          ...emp,
          leaves: {
            all: createEmptyLeave(currentVacationLimit),
            january: createEmptyLeave(currentVacationLimit),
            february: createEmptyLeave(currentVacationLimit),
            march: createEmptyLeave(currentVacationLimit),
            april: createEmptyLeave(currentVacationLimit),
            may: createEmptyLeave(currentVacationLimit),
            june: createEmptyLeave(currentVacationLimit),
            july: createEmptyLeave(currentVacationLimit),
            august: createEmptyLeave(currentVacationLimit),
            september: createEmptyLeave(currentVacationLimit),
            october: createEmptyLeave(currentVacationLimit),
            november: createEmptyLeave(currentVacationLimit),
            december: createEmptyLeave(currentVacationLimit)
          }
        };
      }));
      safeAlert("✅ รีเซ็ตสถิติการขาดลามาสายของทุกคนเป็น 0 เรียบร้อยแล้ว (รายชื่อ บัญชีผู้ใช้งาน และรหัสผ่านยังคงอยู่ตามปกติ)");
    } else {
      if (window.confirm("🚨 ยืนยันการรีเซ็ตระบบทั้งหมดกลับเป็นค่าเริ่มต้นโรงงาน? ข้อมูลรายชื่อที่เพิ่มใหม่และบัญชีทั้งหมดจะถูกลบ!")) {
        const freshData = migrateToMonthly(attendanceRawData);
        setEmployeesData(freshData);
        localStorage.removeItem(`attendance_dashboard_data_v2_year_${selectedYear}`);
        if (selectedYear === '2569') {
          localStorage.removeItem('attendance_dashboard_data_v2');
        }
        handleClearFilters();
        safeAlert("✅ รีเซ็ตระบบทั้งหมดเป็นค่าเริ่มต้นเรียบร้อยแล้ว");
      }
    }
  };

  const handleExportCSV = () => {
    const header = [
      'ลำดับ', 'ชื่อ - สกุล', 'ตำแหน่ง', 'สถานที่ปฏิบัติราชการ',
      'ป่วย(ครั้ง)', 'ป่วย(วัน)', 'พักผ่อน(ครั้ง)', 'พักผ่อน(วัน)', 'คงเหลือวันพักผ่อน(วัน)',
      'กิจ(ครั้ง)', 'กิจ(วัน)', 'ขาดราชการ(วัน)',
      'คลอด(ครั้ง)', 'คลอด(วัน)', 'ช่วยภริยา(ครั้ง)', 'ช่วยภริยา(วัน)',
      'อุปสมบท ฮัจย์(ครั้ง)', 'อุปสมบท ฮัจย์(วัน)', 'ตรวจเลือก(ครั้ง)', 'ตรวจเลือก(วัน)',
      'ศึกษา(ครั้ง)', 'ศึกษา(วัน)', 'ปฏิบัติงาน(ครั้ง)', 'ปฏิบัติงาน(วัน)',
      'ติดตาม(ครั้ง)', 'ติดตาม(วัน)', 'ฟื้นฟู(ครั้ง)', 'ฟื้นฟู(วัน)',
      'รวม(ครั้ง)', 'รวม(วัน)', 'สาย(ครั้ง)', 'สาย(วัน)',
      'ออกนอกพื้นที่(ครั้ง)', 'ออกนอกพื้นที่(ช.ม.)', 'ออกนอกพื้นที่(วัน)'
    ].join(',');
    const rows = employeesData.map(emp => {
      const l = emp.leaves[activeMonth] || createEmptyLeave(30);
      return [emp.id, emp.name, emp.position, emp.location,
        l.sick.count, l.sick.days, l.vacation.count, l.vacation.days, l.vacation.remaining,
        l.personal.count, l.personal.days, l.absent,
        l.maternity.count, l.maternity.days, l.wifeAssist.count, l.wifeAssist.days,
        l.ordination.count, l.ordination.days, l.military.count, l.military.days,
        l.study.count, l.study.days, l.work.count, l.work.days,
        l.follow.count, l.follow.days, l.rehab.count, l.rehab.days,
        l.total.count, l.total.days, l.late.count, l.late.days,
        l.outOfArea.count, l.outOfArea.hours, l.outOfArea.days
      ].join(',');
    });
    const csvContent = "\uFEFF" + [header, ...rows].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `attendance_report_${activeMonth}_${new Date().toISOString().slice(0,10)}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleClearFilters = () => {
    setSearchQuery('');
    setSelectedPosition('');
    setSelectedLocation('');
    setSortBy('id');
  };

  const handlePrintPDF = () => window.print();

  // Helper to convert date YYYY-MM-DD into fiscal year & month key
  const getDateDetails = (dateStr) => {
    const parts = dateStr.split('-');
    if (parts.length !== 3) return null;
    const year = parseInt(parts[0], 10);
    const month = parseInt(parts[1], 10);
    const beYear = year + 543;
    const fiscalYear = month >= 10 ? beYear + 1 : beYear;
    const monthKeys = [
      'january', 'february', 'march', 'april', 'may', 'june',
      'july', 'august', 'september', 'october', 'november', 'december'
    ];
    return { fiscalYear: String(fiscalYear), monthKey: monthKeys[month - 1] };
  };

  // Approved trips out of the workplace, for the admin's statistics. Read again
  // when moving between views, at most once a minute.
  const [approvedDuties, setApprovedDuties] = useState([]);
  const dutiesReadAtRef = useRef(0);
  useEffect(() => {
    if (currentUser?.role !== 'admin' || Date.now() - dutiesReadAtRef.current < 60000) return;
    dutiesReadAtRef.current = Date.now();
    fetchApprovedDuties().then(setApprovedDuties).catch(e => {
      dutiesReadAtRef.current = 0;
      console.error('Failed to load approved duty requests', e);
    });
  }, [currentUser, activeView]);

  // Activity days, for every view that reads statuses. null until read: a saved
  // report is then shown as stored.
  const [activities, setActivities] = useState(null);
  const activitiesReadAtRef = useRef(0);
  useEffect(() => {
    if (!currentUser || Date.now() - activitiesReadAtRef.current < 60000) return;
    activitiesReadAtRef.current = Date.now();
    loadActivities().then(setActivities).catch(e => {
      activitiesReadAtRef.current = 0;
      console.error('Failed to load activity days', e);
    });
  }, [currentUser, activeView]);

  // Computes employee data overridden with daily logs from localStorage
  const overriddenEmployeesData = useMemo(() => {
    const cloned = JSON.parse(JSON.stringify(employeesData));
    const savedOverrides = localStorage.getItem('attendance_dashboard_daily_overrides');
    const agg = {};
    let dailyReports = {};
    
    if (savedOverrides) try {
      const overrides = Object.fromEntries(Object.entries(JSON.parse(savedOverrides))
        .map(([date, entry]) => [date, withActivities(entry, activities, date)]));
      dailyReports = overrides;
      
      Object.entries(overrides).forEach(([dateStr, dayData]) => {
        const details = getDateDetails(dateStr);
        if (!details) return;
        
        if (details.fiscalYear !== String(selectedYear)) return;
        
        const statuses = dayData.statuses || {};
        Object.entries(statuses).forEach(([empIdStr, status]) => {
          const empId = Number(empIdStr);
          if (!agg[empId]) agg[empId] = {};
          if (!agg[empId][details.monthKey]) {
            agg[empId][details.monthKey] = {
              absent: 0,
              sick: 0,
              late: 0,
              vacation: 0,
              maternity: 0,
              outOfArea: 0,
              work: 0,
              personal: 0
            };
          }
          
          if (status === 'late') {
            agg[empId][details.monthKey].late += 1;
          } else if (status === 'gov') {
            agg[empId][details.monthKey].work += 1;
          } else if (status === 'sick') {
            agg[empId][details.monthKey].sick += 1;
          } else if (status === 'absent') {
            agg[empId][details.monthKey].absent += 1;
          } else if (status === 'personal') {
            agg[empId][details.monthKey].personal += 1;
          } else if (status === 'vacation') {
            agg[empId][details.monthKey].vacation += 1;
          } else if (status === 'maternity') {
            agg[empId][details.monthKey].maternity += 1;
          }
        });
      });
    } catch (e) {
      console.error("Failed to parse daily overrides in App level", e);
    }

    // Trips are hours out of a normal working day, on top of the days the
    // daily report has as ไปราชการ.
    const tripsByMonth = tripTotals(
      dutyTrips({ employees: cloned, duties: approvedDuties, dailyReports })
        .map(trip => ({ ...trip, when: getDateDetails(trip.date) }))
        .filter(trip => trip.when?.fiscalYear === String(selectedYear)),
      trip => `${trip.employeeId}:${trip.when.monthKey}`
    );

    cloned.forEach(emp => {
      const empAgg = agg[emp.id];
      if (empAgg) {
        Object.entries(empAgg).forEach(([monthKey, stats]) => {
          if (emp.manualMonthlyEdits?.[monthKey]) return;

          if (!emp.leaves[monthKey]) {
            emp.leaves[monthKey] = {
              sick: { count: 0, days: 0 },
              vacation: { count: 0, days: 0 },
              personal: { count: 0, days: 0 },
              absent: 0,
              maternity: { count: 0, days: 0 },
              late: { count: 0, days: 0 },
              outOfArea: { count: 0, hours: 0, days: 0 },
              work: { count: 0, days: 0 }
            };
          }
          emp.leaves[monthKey].absent = stats.absent;
          emp.leaves[monthKey].sick = { ...emp.leaves[monthKey].sick, count: stats.sick, days: stats.sick };
          emp.leaves[monthKey].personal = { ...emp.leaves[monthKey].personal, count: stats.personal, days: stats.personal };
          emp.leaves[monthKey].vacation = { ...emp.leaves[monthKey].vacation, count: stats.vacation, days: stats.vacation };
          emp.leaves[monthKey].maternity = { ...emp.leaves[monthKey].maternity, count: stats.maternity, days: stats.maternity };
          emp.leaves[monthKey].late = { ...emp.leaves[monthKey].late, count: stats.late, days: stats.late };
          emp.leaves[monthKey].work = { ...emp.leaves[monthKey].work, count: stats.work, days: stats.work };
          emp.leaves[monthKey].outOfArea = { ...emp.leaves[monthKey].outOfArea, count: stats.work, days: stats.work };
        });
      }

      MONTHS_LIST.forEach(({ key: monthKey }) => {
        const trips = tripsByMonth[`${emp.id}:${monthKey}`];
        if (!trips || emp.manualMonthlyEdits?.[monthKey]) return;
        const month = (emp.leaves[monthKey] ||= createEmptyLeave(30));
        const away = month.outOfArea || { count: 0, hours: 0, days: 0 };
        month.outOfArea = {
          count: away.count + trips.count,
          hours: parseFloat(((away.hours || 0) + trips.hours).toFixed(1)),
          days: parseFloat((away.days + hoursToDays(trips.hours)).toFixed(1))
        };
      });

      Object.entries(manualMonthlyOverrides).forEach(([key, override]) => {
        const [year, monthKey, empId] = key.split(':');
        if (year !== String(selectedYear) || String(emp.id) !== empId || !override?.leaves) return;
        emp.leaves[monthKey] = override.leaves;
        emp.manualMonthlyEdits = {
          ...(emp.manualMonthlyEdits || {}),
          [monthKey]: override.updatedAt || true
        };
      });

      const all = {
        sick: { count: 0, days: 0 },
        vacation: { count: 0, days: 0, remaining: emp.leaves.all?.vacation?.remaining ?? 30 },
        personal: { count: 0, days: 0 },
        absent: 0,
        maternity: { count: 0, days: 0 },
        late: { count: 0, days: 0 },
        outOfArea: { count: 0, hours: 0, days: 0 },
        work: { count: 0, days: 0 }
      };
        
      const fiscalMonthsKeys = [
        'october', 'november', 'december', 'january', 'february', 'march',
        'april', 'may', 'june', 'july', 'august', 'september'
      ];
        
      fiscalMonthsKeys.forEach(mKey => {
        const mObj = emp.leaves[mKey];
        if (mObj) {
          all.absent += mObj.absent || 0;
          all.sick.days += mObj.sick?.days || 0;
          all.sick.count += mObj.sick?.count || 0;
          all.late.count += mObj.late?.count || 0;
          all.work.days += mObj.work?.days || 0;
          all.personal.days += mObj.personal?.days || 0;
          all.personal.count += mObj.personal?.count || 0;
          all.vacation.days += mObj.vacation?.days || 0;
          all.vacation.count += mObj.vacation?.count || 0;
          all.maternity.days += mObj.maternity?.days || 0;
          all.maternity.count += mObj.maternity?.count || 0;
          all.outOfArea.count += mObj.outOfArea?.count || 0;
          all.outOfArea.days += mObj.outOfArea?.days || 0;
          all.outOfArea.hours += mObj.outOfArea?.hours || 0;
        }
      });
        
      emp.leaves.all = {
        ...emp.leaves.all,
        absent: all.absent,
        sick: { count: all.sick.count, days: all.sick.days },
        personal: { count: all.personal.count, days: all.personal.days },
        vacation: { count: all.vacation.count, days: all.vacation.days, remaining: parseFloat((30 - all.vacation.days).toFixed(1)) },
        maternity: { count: all.maternity.count, days: all.maternity.days },
        late: { count: all.late.count, days: all.late.count },
        work: { count: all.work.count, days: all.work.days },
        outOfArea: { count: all.outOfArea.count, hours: parseFloat(all.outOfArea.hours.toFixed(1)), days: parseFloat(all.outOfArea.days.toFixed(1)) }
      };
    });

    return cloned;
  }, [employeesData, selectedYear, activeView, overridesVersion, manualMonthlyOverrides, approvedDuties, activities]);

  // Build flat "display" dataset for current active month
  const displayData = overriddenEmployeesData.map(emp => ({
    ...emp,
    leaves: emp.leaves[activeMonth] || createEmptyLeave(30)
  }));

  const handleDailyOverridesSaved = (snapshot, cloudSynced) => {
    if (cloudSynced) {
      localOverridesDirtyRef.current = false;
      lastOverridesSnapshotRef.current = snapshot;
    } else {
      localOverridesDirtyRef.current = true;
    }
    setOverridesVersion(v => v + 1);
  };

  const filteredAndSortedData = displayData
    .filter(emp => {
      const matchSearch = emp.name.toLowerCase().includes(searchQuery.toLowerCase());
      const matchPos = selectedPosition ? emp.position === selectedPosition : true;
      const matchLoc = selectedLocation ? emp.location === selectedLocation : true;
      return matchSearch && matchPos && matchLoc;
    })
    .sort((a, b) => {
      switch (sortBy) {
        case 'position-asc': {
          const posA = getPositionRank(a.position);
          const posB = getPositionRank(b.position);
          if (posA !== posB) return posA - posB;
          const locA = getLocationRank(a.location);
          const locB = getLocationRank(b.location);
          if (locA !== locB) return locA - locB;
          if (locA >= 10 && a.location !== b.location) {
            return a.location.localeCompare(b.location, 'th');
          }
          return a.name.localeCompare(b.name, 'th');
        }
        case 'location-asc': {
          const locA = getLocationRank(a.location);
          const locB = getLocationRank(b.location);
          if (locA !== locB) return locA - locB;
          if (locA >= 10 && a.location !== b.location) {
            const locComp = a.location.localeCompare(b.location, 'th');
            if (locComp !== 0) return locComp;
          }
          const posA = getPositionRank(a.position);
          const posB = getPositionRank(b.position);
          if (posA !== posB) return posA - posB;
          return a.name.localeCompare(b.name, 'th');
        }
        case 'sick-desc': return b.leaves.sick.days - a.leaves.sick.days;
        case 'vacation-desc': return b.leaves.vacation.days - a.leaves.vacation.days;
        case 'personal-desc': return b.leaves.personal.days - a.leaves.personal.days;
        case 'absent-desc': return b.leaves.absent - a.leaves.absent;
        case 'late-desc': return b.leaves.late.count - a.leaves.late.count;
        case 'total-desc': return b.leaves.total.days - a.leaves.total.days;
        default: {
          const indexA = a.sortIndex !== undefined ? a.sortIndex : (typeof a.id === 'number' ? a.id : 999);
          const indexB = b.sortIndex !== undefined ? b.sortIndex : (typeof b.id === 'number' ? b.id : 999);
          if (indexA !== indexB) {
            return indexA - indexB;
          }
          return a.name.localeCompare(b.name, 'th');
        }
      }
    });

  const activeSelectedEmployee = selectedEmployee
    ? displayData.find(emp => emp.id === selectedEmployee.id)
    : null;

  const activeMonthLabel = monthsList.find(m => m.key === activeMonth)?.label || '';

  if (!currentUser) return <LoginPage />;

  return (
    <div className="dashboard-container">
      {rosterLoadError && (
        <div role="alert" className="no-print" style={{ padding: '10px 16px', marginBottom: '12px', borderRadius: '10px', background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.4)', color: 'var(--text-main)', fontWeight: 700, fontSize: '0.85rem' }}>
          {rosterLoadError}
        </div>
      )}
      {/* ============================================================ Header */}
      <header className={`dashboard-header animate-fade-in ${activeView === VIEWS.PRINT_SUMMARY ? 'no-print' : ''}`} style={{ position: 'relative' }}>
        <div className="title-section">
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '4px' }}>
            <h1 style={{ margin: 0 }}>ระบบรายงานสถิติการปฏิบัติงานและการลา ({activeView === VIEWS.STATS_SUMMARY || activeMonth === 'all' ? `ปีงบประมาณ ${selectedYear}` : `${activeMonthLabel} · ปีงบ ${selectedYear}`})</h1>
            <span style={{ background: 'rgba(159, 122, 234, 0.15)', color: 'var(--primary)', border: '1px solid rgba(159, 122, 234, 0.3)', padding: '4px 10px', borderRadius: '8px', fontSize: '0.72rem', fontWeight: 'bold' }}>
              💻 พัฒนาระบบโดย นายณัฐิวุฒิ พลนาคู
            </span>
          </div>
          <p>แดชบอร์ดจำแนกข้อมูล ขาด ลา มาสาย รายบุคคล รายเดือน พร้อมระบบออกรายงาน PDF</p>
        </div>
        <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
          <NotificationBell onNavigate={(view) => setActiveView(view)} />
          <button
            className="mobile-logout-btn"
            onClick={logout}
            title="ออกจากระบบ"
            aria-label="ออกจากระบบ"
          >
            🚪 ออก
          </button>
          <button className="mobile-menu-toggle" onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}>
            {isMobileMenuOpen ? '✕' : '☰'}
          </button>
          <div className={`header-actions ${isMobileMenuOpen ? 'open' : ''}`}>
            {/* Report/database tools are irrelevant to the director's approval-only page */}
            {currentUser?.role !== 'director' && (
              <>
                {/* Overwrites the roster and statistics for everybody */}
                {currentUser?.role === 'admin' && (
                <button onClick={handleResetDatabase} style={{ padding: '10px 14px', background: 'rgba(239, 68, 68, 0.08)', border: '1px solid rgba(239, 68, 68, 0.2)', color: 'var(--red)', borderRadius: '12px', cursor: 'pointer', fontWeight: 600, fontSize: '0.82rem' }}>🔄 รีเซ็ต</button>
                )}
                <button onClick={handlePrintPDF} style={{ padding: '10px 14px', background: 'rgba(159, 122, 234, 0.08)', border: '1px solid rgba(159, 122, 234, 0.2)', color: 'var(--primary)', borderRadius: '12px', cursor: 'pointer', fontWeight: 600, fontSize: '0.82rem' }}>📄 PDF</button>
                <button onClick={handleExportCSV} style={{ padding: '10px 14px', background: 'rgba(16, 185, 129, 0.08)', border: '1px solid rgba(16, 185, 129, 0.2)', color: 'var(--green)', borderRadius: '12px', cursor: 'pointer', fontWeight: 600, fontSize: '0.82rem' }}>📥 CSV</button>
              </>
            )}
            <button onClick={() => setTheme(t => t === 'dark' ? 'light' : 'dark')} style={{ padding: '10px', background: 'var(--bg-card)', border: '1px solid var(--border-color)', color: 'var(--text-main)', borderRadius: '12px', cursor: 'pointer', fontSize: '1.1rem' }}>
              {theme === 'dark' ? '☀️' : '🌙'}
            </button>
            {currentUser && (
              <button 
                onClick={() => setIsProfileModalOpen(true)}
                style={{ 
                  padding: '10px 14px', 
                  background: 'rgba(255, 255, 255, 0.05)', 
                  border: '1px solid var(--border-color)', 
                  color: 'var(--text-main)', 
                  borderRadius: '12px', 
                  cursor: 'pointer', 
                  fontWeight: 600, 
                  fontSize: '0.82rem',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px'
                }}
              >
                ⚙️ ตั้งค่าบัญชี
              </button>
            )}
            <button className="desktop-logout-btn" onClick={logout} style={{ padding: '10px 16px', background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.25)', color: 'var(--red)', borderRadius: '12px', cursor: 'pointer', fontWeight: 600, fontSize: '0.82rem' }}>🚪 Logout</button>
          </div>
        </div>
      </header>
{currentUser?.role === 'admin' && <UserManagement employeesData={employeesData} />}

      {/* ============================================================ View Mode Toggle */}
      <div className="no-print view-mode-tabs">
        {currentUser?.role === 'user' ? (
          <>
            <button
              onClick={() => setActiveView(VIEWS.MY_DASHBOARD)}
              style={{
                padding: '10px 20px',
                background: activeView === VIEWS.MY_DASHBOARD ? 'linear-gradient(135deg, var(--primary) 0%, var(--secondary) 100%)' : 'transparent',
                border: 'none',
                color: '#fff',
                borderRadius: '10px',
                cursor: 'pointer',
                fontWeight: 700,
                fontSize: '0.85rem',
                transition: 'var(--transition-smooth)',
                boxShadow: activeView === VIEWS.MY_DASHBOARD ? '0 0 12px var(--primary-glow)' : 'none'
              }}
            >
              📱 หน้าของฉัน
            </button>
            <button
              onClick={() => setActiveView(VIEWS.LEAVE_SYSTEM)}
              style={{
                padding: '10px 20px',
                background: activeView === VIEWS.LEAVE_SYSTEM ? 'linear-gradient(135deg, var(--primary) 0%, var(--secondary) 100%)' : 'transparent',
                border: 'none',
                color: '#fff',
                borderRadius: '10px',
                cursor: 'pointer',
                fontWeight: 700,
                fontSize: '0.85rem',
                transition: 'var(--transition-smooth)',
                boxShadow: activeView === VIEWS.LEAVE_SYSTEM ? '0 0 12px var(--primary-glow)' : 'none'
              }}
            >
              📬 ระบบลาออนไลน์
            </button>
            <button
              onClick={() => setActiveView(VIEWS.OUT_OF_OFFICE)}
              style={{
                padding: '10px 20px',
                background: activeView === VIEWS.OUT_OF_OFFICE ? 'linear-gradient(135deg, var(--primary) 0%, var(--secondary) 100%)' : 'transparent',
                border: 'none',
                color: '#fff',
                borderRadius: '10px',
                cursor: 'pointer',
                fontWeight: 700,
                fontSize: '0.85rem',
                transition: 'var(--transition-smooth)',
                boxShadow: activeView === VIEWS.OUT_OF_OFFICE ? '0 0 12px var(--primary-glow)' : 'none'
              }}
            >
              🚗 ออกนอกสถานที่
            </button>
          </>
        ) : currentUser?.role === 'director' ? (
          <>
            <button
              onClick={() => setActiveView(VIEWS.LEAVE_SYSTEM)}
              style={{
                padding: '10px 20px',
                background: activeView === VIEWS.LEAVE_SYSTEM ? 'linear-gradient(135deg, var(--primary) 0%, var(--secondary) 100%)' : 'transparent',
                border: 'none',
                color: '#fff',
                borderRadius: '10px',
                cursor: 'pointer',
                fontWeight: 700,
                fontSize: '0.85rem',
                transition: 'var(--transition-smooth)',
                boxShadow: activeView === VIEWS.LEAVE_SYSTEM ? '0 0 12px var(--primary-glow)' : 'none'
              }}
            >
              📬 อนุมัติการลาออนไลน์
            </button>
            <button
              onClick={() => setActiveView(VIEWS.OUT_OF_OFFICE)}
              style={{
                padding: '10px 20px',
                background: activeView === VIEWS.OUT_OF_OFFICE ? 'linear-gradient(135deg, var(--primary) 0%, var(--secondary) 100%)' : 'transparent',
                border: 'none',
                color: '#fff',
                borderRadius: '10px',
                cursor: 'pointer',
                fontWeight: 700,
                fontSize: '0.85rem',
                transition: 'var(--transition-smooth)',
                boxShadow: activeView === VIEWS.OUT_OF_OFFICE ? '0 0 12px var(--primary-glow)' : 'none'
              }}
            >
              🚗 อนุมัติออกนอกสถานที่
            </button>
          </>
        ) : (
          <>
            <button
              onClick={() => setActiveView(VIEWS.DASHBOARD)}
              style={{
                padding: '10px 20px',
                background: activeView === VIEWS.DASHBOARD ? 'linear-gradient(135deg, var(--primary) 0%, var(--secondary) 100%)' : 'transparent',
                border: 'none',
                color: '#fff',
                borderRadius: '10px',
                cursor: 'pointer',
                fontWeight: 700,
                fontSize: '0.85rem',
                transition: 'var(--transition-smooth)',
                boxShadow: activeView === VIEWS.DASHBOARD ? '0 0 12px var(--primary-glow)' : 'none'
              }}
            >
              📊 แดชบอร์ดภาพรวม
            </button>
            <button
              onClick={() => setActiveView(VIEWS.STATS_SUMMARY)}
              style={{
                padding: '10px 20px',
                background: activeView === VIEWS.STATS_SUMMARY ? 'linear-gradient(135deg, var(--primary) 0%, var(--secondary) 100%)' : 'transparent',
                border: 'none',
                color: '#fff',
                borderRadius: '10px',
                cursor: 'pointer',
                fontWeight: 700,
                fontSize: '0.85rem',
                transition: 'var(--transition-smooth)',
                boxShadow: activeView === VIEWS.STATS_SUMMARY ? '0 0 12px var(--primary-glow)' : 'none'
              }}
            >
              📈 สรุปสถิติรายปี/เดือน
            </button>
            <button
              onClick={() => setActiveView(VIEWS.PRINT_SUMMARY)}
              style={{
                padding: '10px 20px',
                background: activeView === VIEWS.PRINT_SUMMARY ? 'linear-gradient(135deg, var(--primary) 0%, var(--secondary) 100%)' : 'transparent',
                border: 'none',
                color: '#fff',
                borderRadius: '10px',
                cursor: 'pointer',
                fontWeight: 700,
                fontSize: '0.85rem',
                transition: 'var(--transition-smooth)',
                boxShadow: activeView === VIEWS.PRINT_SUMMARY ? '0 0 12px var(--primary-glow)' : 'none'
              }}
            >
              📋 รายงาน ขาด ลา สาย
            </button>
            <button
              onClick={() => setActiveView(VIEWS.INDIVIDUAL)}
              style={{
                padding: '10px 20px',
                background: activeView === VIEWS.INDIVIDUAL ? 'linear-gradient(135deg, var(--primary) 0%, var(--secondary) 100%)' : 'transparent',
                border: 'none',
                color: '#fff',
                borderRadius: '10px',
                cursor: 'pointer',
                fontWeight: 700,
                fontSize: '0.85rem',
                transition: 'var(--transition-smooth)',
                boxShadow: activeView === VIEWS.INDIVIDUAL ? '0 0 12px var(--primary-glow)' : 'none'
              }}
            >
              👤 รายงานรายบุคคล
            </button>
            <button
              onClick={() => setActiveView(VIEWS.DAILY_REPORT)}
              style={{
                padding: '10px 20px',
                background: activeView === VIEWS.DAILY_REPORT ? 'linear-gradient(135deg, var(--primary) 0%, var(--secondary) 100%)' : 'transparent',
                border: 'none',
                color: '#fff',
                borderRadius: '10px',
                cursor: 'pointer',
                fontWeight: 700,
                fontSize: '0.85rem',
                transition: 'var(--transition-smooth)',
                boxShadow: activeView === VIEWS.DAILY_REPORT ? '0 0 12px var(--primary-glow)' : 'none'
              }}
            >
              📅 ออกรายงานประจำวัน
            </button>
            <button
              onClick={() => setActiveView(VIEWS.LEAVE_SYSTEM)}
              style={{
                padding: '10px 20px',
                background: activeView === VIEWS.LEAVE_SYSTEM ? 'linear-gradient(135deg, var(--primary) 0%, var(--secondary) 100%)' : 'transparent',
                border: 'none',
                color: '#fff',
                borderRadius: '10px',
                cursor: 'pointer',
                fontWeight: 700,
                fontSize: '0.85rem',
                transition: 'var(--transition-smooth)',
                boxShadow: activeView === VIEWS.LEAVE_SYSTEM ? '0 0 12px var(--primary-glow)' : 'none'
              }}
            >
              📬 ระบบลาออนไลน์
            </button>
            <button
              onClick={() => setActiveView(VIEWS.OUT_OF_OFFICE)}
              style={{
                padding: '10px 20px',
                background: activeView === VIEWS.OUT_OF_OFFICE ? 'linear-gradient(135deg, var(--primary) 0%, var(--secondary) 100%)' : 'transparent',
                border: 'none',
                color: '#fff',
                borderRadius: '10px',
                cursor: 'pointer',
                fontWeight: 700,
                fontSize: '0.85rem',
                transition: 'var(--transition-smooth)',
                boxShadow: activeView === VIEWS.OUT_OF_OFFICE ? '0 0 12px var(--primary-glow)' : 'none'
              }}
            >
              🚗 ออกนอกสถานที่
            </button>
            {currentUser?.role === 'admin' && (
              <button
                onClick={() => setActiveView(VIEWS.PERSONNEL)}
                style={{
                  padding: '10px 20px',
                  background: activeView === VIEWS.PERSONNEL ? 'linear-gradient(135deg, var(--primary) 0%, var(--secondary) 100%)' : 'transparent',
                  border: 'none',
                  color: '#fff',
                  borderRadius: '10px',
                  cursor: 'pointer',
                  fontWeight: 700,
                  fontSize: '0.85rem',
                  transition: 'var(--transition-smooth)',
                  boxShadow: activeView === VIEWS.PERSONNEL ? '0 0 12px var(--primary-glow)' : 'none'
                }}
              >
                👥 จัดการบุคลากร
              </button>
            )}
          </>
        )}
      </div>

      {/* ============================================================ Month Selector Tabs */}
      {activeView !== VIEWS.DAILY_REPORT && activeView !== VIEWS.STATS_SUMMARY && activeView !== VIEWS.PRINT_SUMMARY && activeView !== VIEWS.LEAVE_SYSTEM && activeView !== VIEWS.OUT_OF_OFFICE && activeView !== VIEWS.PERSONNEL && activeView !== VIEWS.MY_DASHBOARD && (
        <div className="month-selector-container animate-fade-in">
          <select
            aria-label="ปีงบประมาณ"
            className="month-tab"
            value={selectedYear}
            onChange={e => handleYearChange(e.target.value)}
          >
            {fiscalYearOptions().map(year => (
              <option key={year} value={year}>ปีงบประมาณ {year}</option>
            ))}
          </select>
          {monthsList.map(month => (
            <button
              key={month.key}
              className={`month-tab ${activeMonth === month.key ? 'active' : ''}`}
              onClick={() => setActiveMonth(month.key)}
            >
              {month.label}
            </button>
          ))}
        </div>
      )}

      {/* ============================================================ Main Content */}
      {activeView === VIEWS.MY_DASHBOARD ? (
        <MyDashboard currentUser={currentUser} employeesData={overriddenEmployeesData} overridesVersion={overridesVersion} activities={activities} />
      ) : activeView === VIEWS.DASHBOARD ? (
        <>
          <OverviewCards data={filteredAndSortedData} />
          <LeaveCharts data={filteredAndSortedData} />
          <Filters
            searchQuery={searchQuery}
            setSearchQuery={setSearchQuery}
            selectedPosition={selectedPosition}
            setSelectedPosition={setSelectedPosition}
            selectedLocation={selectedLocation}
            setSelectedLocation={setSelectedLocation}
            positionsList={positionsList}
            locationsList={locationsList}
            sortBy={sortBy}
            setSortBy={setSortBy}
            onClear={handleClearFilters}
          />
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', marginTop: '24px', flexWrap: 'wrap', gap: '10px' }}>
            <h3 style={{ fontSize: '1.2rem', fontWeight: 700, margin: 0 }}>📋 รายชื่อบุคลากรทางการศึกษา ({filteredAndSortedData.length} คน)</h3>
            <button 
              onClick={() => setShowAddForm(!showAddForm)}
              style={{
                padding: '8px 16px',
                background: showAddForm ? 'rgba(239, 68, 68, 0.08)' : 'rgba(16, 185, 129, 0.08)',
                border: showAddForm ? '1px solid rgba(239, 68, 68, 0.25)' : '1px solid rgba(16, 185, 129, 0.25)',
                color: showAddForm ? 'var(--red)' : 'var(--green)',
                borderRadius: '8px',
                fontSize: '0.8rem',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              {showAddForm ? '✖️ ปิดฟอร์ม' : '➕ เพิ่มบุคลากรใหม่'}
            </button>
          </div>

          {/* Collapsible Add Form */}
          {showAddForm && (
            <form onSubmit={handleAddEmployee} className="glass-panel animate-fade-in" style={{
              padding: '20px',
              marginBottom: '20px',
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
              gap: '12px',
              alignItems: 'end'
            }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '4px' }}>ชื่อ - นามสกุล</label>
                <input 
                  type="text" 
                  value={newEmpName}
                  onChange={(e) => setNewEmpName(e.target.value)}
                  placeholder="เช่น นายรักการเรียน ดีเด่น"
                  style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.82rem' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '4px' }}>ตำแหน่ง</label>
                <input 
                  type="text" 
                  value={newEmpPos}
                  onChange={(e) => setNewEmpPos(e.target.value)}
                  placeholder="เช่น ครูผู้ช่วย / พนักงานธุรการ"
                  style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.82rem' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '4px' }}>สถานที่ปฏิบัติราชการ</label>
                <input 
                  type="text" 
                  value={newEmpLoc}
                  onChange={(e) => setNewEmpLoc(e.target.value)}
                  placeholder="เช่น ศูนย์การศึกษาพิเศษฯ"
                  style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.82rem' }}
                />
              </div>
              <button type="submit" className="glow-button" style={{ height: '36px', padding: '0 16px', fontSize: '0.8rem', whiteSpace: 'nowrap' }}>
                ➕ บันทึกข้อมูลบุคลากร
              </button>
            </form>
          )}

          <EmployeeTable 
            data={filteredAndSortedData} 
            onSelectEmployee={setSelectedEmployee} 
            onDeleteEmployee={handleDeleteEmployee} 
          />
          <div id="import-section" style={{ marginTop: '32px' }}>
            <div style={{ display: 'flex', gap: '8px', marginBottom: '16px', borderBottom: '1px solid var(--border-color)', paddingBottom: '12px' }}>
              <button 
                onClick={() => setImportMode('csv')}
                style={{
                  padding: '8px 16px',
                  background: importMode === 'csv' ? 'rgba(159, 122, 234, 0.1)' : 'transparent',
                  border: importMode === 'csv' ? '1px solid rgba(159, 122, 234, 0.25)' : 'none',
                  color: importMode === 'csv' ? 'var(--primary)' : 'var(--text-muted)',
                  borderRadius: '8px',
                  fontWeight: 600,
                  fontSize: '0.85rem',
                  cursor: 'pointer'
                }}
              >
                📊 นำเข้าด้วย CSV
              </button>
              <button 
                onClick={() => setImportMode('ocr')}
                style={{
                  padding: '8px 16px',
                  background: importMode === 'ocr' ? 'rgba(159, 122, 234, 0.1)' : 'transparent',
                  border: importMode === 'ocr' ? '1px solid rgba(159, 122, 234, 0.25)' : 'none',
                  color: importMode === 'ocr' ? 'var(--primary)' : 'var(--text-muted)',
                  borderRadius: '8px',
                  fontWeight: 600,
                  fontSize: '0.85rem',
                  cursor: 'pointer'
                }}
              >
                📷 นำเข้าด้วยรูปภาพ (OCR)
              </button>
              <button 
                onClick={() => setImportMode('sheets')}
                style={{
                  padding: '8px 16px',
                  background: importMode === 'sheets' ? 'rgba(159, 122, 234, 0.1)' : 'transparent',
                  border: importMode === 'sheets' ? '1px solid rgba(159, 122, 234, 0.25)' : 'none',
                  color: importMode === 'sheets' ? 'var(--primary)' : 'var(--text-muted)',
                  borderRadius: '8px',
                  fontWeight: 600,
                  fontSize: '0.85rem',
                  cursor: 'pointer'
                }}
              >
                🟢 นำเข้าด้วย Google Sheets & ซิงค์ Supabase
              </button>
            </div>
            {importMode === 'csv' ? (
              <CSVImporter onImportData={handleImportData} />
            ) : importMode === 'ocr' ? (
              <OCRImporter employeesData={employeesData} onImportData={handleImportData} />
            ) : (
              <GoogleSheetsImporter onImportData={handleImportData} employeesData={employeesData} />
            )}
          </div>
        </>
      ) : activeView === VIEWS.INDIVIDUAL ? (
        <IndividualReportView data={filteredAndSortedData} />
      ) : activeView === VIEWS.STATS_SUMMARY ? (
        <LeaveSummaryDashboard
          employeesData={overriddenEmployeesData}
          selectedYear={selectedYear}
          onYearChange={handleYearChange}
          positionsList={positionsList}
          locationsList={locationsList}
        />
      ) : activeView === VIEWS.PRINT_SUMMARY ? (
        <IndividualLeaveSummaryReport
          employeesData={overriddenEmployeesData}
          selectedYear={selectedYear}
          onDailyOverridesSaved={handleDailyOverridesSaved}
          approvedDuties={approvedDuties}
          activities={activities}
        />
      ) : activeView === VIEWS.LEAVE_SYSTEM ? (
        <LeaveOnlineSystem employeesData={employeesData} setEmployeesData={setEmployeesData} />
      ) : activeView === VIEWS.OUT_OF_OFFICE ? (
        <DutyOutsideSystem employeesData={employeesData} />
      ) : activeView === VIEWS.PERSONNEL ? (
        <PersonnelManager employeesData={employeesData} setEmployeesData={setEmployeesData} />
      ) : (
        <DailyReportGenerator
          employeesData={employeesData}
          activities={activities}
          onActivitiesChange={setActivities}
          onDailyOverridesSaved={handleDailyOverridesSaved}
        />
      )}

      {/* ============================================================ Employee Modal */}
      {activeSelectedEmployee && (
        <EmployeeModal
          employee={activeSelectedEmployee}
          activeMonth={activeMonth}
          activeMonthLabel={activeMonthLabel}
          onClose={() => setSelectedEmployee(null)}
          onUpdateEmployee={handleUpdateEmployee}
        />
      )}

      {/* ============================================================ Profile Settings Modal */}
      {isProfileModalOpen && (
        <div className="modal-overlay" onClick={() => setIsProfileModalOpen(false)}>
          <div className="modal-content animate-fade-in" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '420px', padding: '28px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border-color)', paddingBottom: '12px', marginBottom: '20px' }}>
              <h3 style={{ fontSize: '1.15rem', fontWeight: 800, margin: 0, color: 'var(--primary)' }}>⚙️ ตั้งค่าบัญชีผู้ใช้</h3>
              <button 
                onClick={() => setIsProfileModalOpen(false)}
                style={{
                  background: 'none', border: 'none', color: 'var(--text-main)', cursor: 'pointer', fontSize: '1.2rem', fontWeight: 'bold'
                }}
              >✕</button>
            </div>
            
            <form onSubmit={handleSaveProfileSettings} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <label style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-muted)' }}>Username</label>
                <input
                  type="text"
                  required
                  value={profileUsername}
                  onChange={(e) => setProfileUsername(e.target.value)}
                  style={{
                    padding: '10px 14px', background: 'var(--bg-dark)', border: '1px solid var(--border-color)', borderRadius: '10px', color: 'var(--text-main)', outline: 'none', fontSize: '0.85rem'
                  }}
                />
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <label style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-muted)' }}>รหัสผ่านใหม่</label>
                <input
                  type="password"
                  required
                  value={profilePassword}
                  onChange={(e) => setProfilePassword(e.target.value)}
                  style={{
                    padding: '10px 14px', background: 'var(--bg-dark)', border: '1px solid var(--border-color)', borderRadius: '10px', color: 'var(--text-main)', outline: 'none', fontSize: '0.85rem'
                  }}
                />
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <label style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-muted)' }}>ชื่อแสดงผล</label>
                <input
                  type="text"
                  required
                  value={profileDisplayName}
                  onChange={(e) => setProfileDisplayName(e.target.value)}
                  style={{
                    padding: '10px 14px', background: 'var(--bg-dark)', border: '1px solid var(--border-color)', borderRadius: '10px', color: 'var(--text-main)', outline: 'none', fontSize: '0.85rem'
                  }}
                />
              </div>

              {profileError && (
                <div style={{ color: 'var(--red)', fontSize: '0.82rem', textAlign: 'center' }}>
                  ⚠️ {profileError}
                </div>
              )}

              {profileSuccess && (
                <div style={{ color: 'var(--green)', fontSize: '0.82rem', textAlign: 'center' }}>
                  {profileSuccess}
                </div>
              )}

              <div style={{ display: 'flex', gap: '10px', marginTop: '10px' }}>
                <button
                  type="button"
                  onClick={() => setIsProfileModalOpen(false)}
                  style={{
                    flex: 1, padding: '11px', background: 'rgba(255,255,255,0.04)', border: '1px solid var(--border-color)', color: 'var(--text-muted)', borderRadius: '10px', fontWeight: 600, cursor: 'pointer', fontSize: '0.85rem'
                  }}
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  className="glow-button"
                  style={{
                    flex: 2, padding: '11px', justifyContent: 'center', fontSize: '0.85rem'
                  }}
                >
                  💾 บันทึก
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <footer style={{ marginTop: '60px', textAlign: 'center', padding: '24px 0', borderTop: '1px solid var(--border-color)', fontSize: '0.85rem', color: 'var(--text-muted)' }}>
        © {new Date().getFullYear()} ศูนย์การศึกษาพิเศษประจำจังหวัดปทุมธานี | พัฒนาระบบโดย <strong>นายณัฐิวุฒิ พลนาคู</strong>
      </footer>
    </div>
  );
}

export default App;
