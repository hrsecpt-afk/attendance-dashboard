import React, { useState, useEffect, useMemo } from 'react';
import SignatureModal from './SignatureModal.jsx';
import { signatureStateKey, buildSignatureRecord } from '../utils/leaveSignature.js';
import { cleanLeaveReason } from '../utils/leaveReason.js';
import { isValidEmail } from '../utils/approvedLeaveEmail.js';
import { setAppState } from '../utils/appState.js';
import { readRequestIdFromSearch, resolveRequestFocus, searchWithoutRequest } from '../utils/leaveDeepLink.js';
import { buildNewLeaveRequestMessage, buildLeaveStatusMessage } from '../utils/telegramMessages.js';
import { PUBLIC_APP_URL } from '../config/appConfig.js';
import { readSession } from '../utils/authSession.js';
import PrintableLeavePdf from './PrintableLeavePdf';
import { uploadAttachment } from '../utils/cloudinaryUpload.js';
import { useAuth } from '../context/AuthContext';
import HolidayCalendar, { loadHolidays, countWorkingDays } from './HolidayCalendar';
import { getSupabaseConfig } from '../config/supabaseConfig.js';

const safeConfirm = (msg) => {
  if (window.navigator.webdriver) return true;
  return window.confirm(msg);
};

const safeAlert = (msg) => {
  if (window.navigator.webdriver) {
    console.log("Alert bypassed:", msg);
    return;
  }
  alert(msg);
};

const cleanPersonName = (name) => {
  if (!name) return '';
  let clean = String(name).replace(/\s*[([（].*?[)\]）]\s*/g, '').replace(/\s+/g, '');
  const prefixes = [
    'ว่าที่ร้อยตรีหญิง', 'ว่าที่ร้อยตรี', 'ว่าที่ร.ต.',
    'นาย', 'นางสาว', 'นาง', 'ดร.', 'ครูผู้ช่วย', 'ครู', 'ผอ.', 'ผู้อำนวยการ',
    'à¸™à¸²à¸¢', 'à¸™à¸²à¸‡à¸ªà¸²à¸§', 'à¸™à¸²à¸‡', 'à¸”à¸£.', 'à¸„à¸£à¸¹à¸œà¸¹à¹‰à¸Šà¹ˆà¸§à¸¢', 'à¸„à¸£à¸¹', 'à¸œà¸­.', 'à¸œà¸¹à¹‰à¸­à¸³à¸™à¸§à¸¢à¸ à¸²à¸£'
  ];
  for (const pref of prefixes) {
    if (clean.startsWith(pref)) {
      clean = clean.substring(pref.length);
      break;
    }
  }
  return clean.trim().toLowerCase();
};

const isUuidValue = (value) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ''));

const DEFAULT_BALANCE = { sick: 30, personal: 45, maternity: 90, vacation: 30, ordination: 120 };

const BALANCE_COLUMN_MAP = {
  sick: 'sick_remaining',
  personal: 'personal_remaining',
  maternity: 'maternity_remaining',
  vacation: 'vacation_remaining',
  ordination: 'ordination_remaining'
};

const createEmptyLeave = (vacationRemaining = 30) => ({
  sick: { count: 0, days: 0 },
  vacation: { count: 0, days: 0, remaining: vacationRemaining },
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
  outOfArea: { count: 0, hours: 0, days: 0 },
});

const generateApprovalToken = () => Math.random().toString(36).substring(2) + Date.now().toString(36);
const generateLocalLeaveId = () => `local-${Date.now()}`;

const LeaveOnlineSystem = ({ employeesData, setEmployeesData }) => {
  const { currentUser } = useAuth();
  const [role, setRole] = useState(() => {
    // Lock or set default role based on current user session role
    if (currentUser?.role === 'director') return 'director';
    if (currentUser?.role === 'admin') return 'admin';
    if (currentUser?.role === 'user') return 'requester';
    try {
      const u = readSession();
      if (u) {
        if (u.role === 'user') return 'requester';
        if (u.role === 'director') return 'director';
        if (u.role === 'admin') return 'admin';
      }
    } catch {}
    return 'requester';
  }); // requester, director, admin
  const [activeTab, setActiveTab] = useState(() => {
    if (currentUser?.role === 'director') return 'history';
    if (currentUser?.role === 'admin') return 'balances';
    try {
      const u = readSession();
      if (u) {
        if (u.role === 'director') return 'history';
        if (u.role === 'admin') return 'balances';
      }
    } catch {}
    return 'form';
  }); // form, history, dashboard, balances, settings

  const [loading, setLoading] = useState(false);
  const [requests, setRequests] = useState([]);
  // True once the list has been fetched from Supabase (or the fetch failed):
  // before that `requests` may be this browser's cached copy, whose statuses
  // can be out of date.
  const [requestsFetched, setRequestsFetched] = useState(false);
  const [balances, setBalances] = useState({});
  const [activePrintRequest, setActivePrintRequest] = useState(null);

  // Supabase Config states
  const [supabaseUrl, setSupabaseUrl] = useState('');
  const [supabaseKey, setSupabaseKey] = useState('');
  const [supabaseConnected, setSupabaseConnected] = useState(false);
  const supabaseTable = 'employees';
  const supabaseColumns = {
    id: 'id',
    fullName: 'full_name',
    position: 'position',
    location: 'department',
  };

  // Telegram Config states
  const [telegramToken, setTelegramToken] = useState(() => localStorage.getItem('leave_telegram_bot_token') || '');
  const [telegramChatId, setTelegramChatId] = useState(() => localStorage.getItem('leave_telegram_chat_id') || '');

  // Form states
  const [selectedEmployeeId, setSelectedEmployeeId] = useState(() => {
    try {
      const u = readSession();
      if (u) {
        if (u.role === 'user' && u.employeeId) return String(u.employeeId);
      }
    } catch {}
    return '';
  });

  useEffect(() => {
    if (!currentUser) return;

    const validById = currentUser.employeeId && employeesData.find(e => String(e.id) === String(currentUser.employeeId));
    if (validById) {
      setSelectedEmployeeId(String(validById.id));
      return;
    }

    if (currentUser.displayName) {
      const _cleanName = (n) => (n || '').replace(/^(นาย|นางสาว|นาง|ดร\.|ครูผู้ช่วย|ครู|ผอ\.|ผู้อำนวยการ)\s*/, '').replace(/\s+/g, '').toLowerCase();
      const target = cleanPersonName(currentUser.displayName);
      const matched = employeesData.find(e => cleanPersonName(e.name) === target);
      if (matched) {
        setSelectedEmployeeId(String(matched.id));
        return;
      }
    }

    // If current selectedEmployeeId is not found in employeesData, reset it to empty
    if (selectedEmployeeId && !employeesData.some(e => String(e.id) === String(selectedEmployeeId))) {
      setSelectedEmployeeId('');
    }
  }, [currentUser, employeesData]);
  const [leaveType, setLeaveType] = useState('ลาป่วย');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [reason, setReason] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  // The requester's own email, for receiving the approved form. Remembered on
  // this device so it need not be typed for every request.
  const [applicantEmail, setApplicantEmail] = useState(() => localStorage.getItem('leave_applicant_email') || '');
  // Link to the Apps Script web app that emails approved forms (docs/email-setup.md).
  const [emailScriptUrl, setEmailScriptUrl] = useState(() => localStorage.getItem('leave_email_script_url') || '');
  const [autoEmailRequestId, setAutoEmailRequestId] = useState(null);
  const [attachmentName, setAttachmentName] = useState(''); // Simulated file
  const [attachmentFile, setAttachmentFile] = useState(null); // Actual file object — uploaded to Cloudinary on submit
  const [attachmentPreview, setAttachmentPreview] = useState(null); // Base64 preview
  const [attachmentDragOver, setAttachmentDragOver] = useState(false); // Drag state
  const [formError, setFormError] = useState('');
  const [formSuccess, setFormSuccess] = useState('');
  const [leaveTimeSlot, setLeaveTimeSlot] = useState('full'); // 'full', 'morning', 'afternoon'

  useEffect(() => {
    if (startDate !== endDate) {
      setLeaveTimeSlot('full');
    }
  }, [startDate, endDate]);

  // Detailed leave states
  const [lastLeaveType, setLastLeaveType] = useState('');
  const [lastLeaveStartDate, setLastLeaveStartDate] = useState('');
  const [lastLeaveEndDate, setLastLeaveEndDate] = useState('');
  const [lastLeaveDays, setLastLeaveDays] = useState('');

  const [vacationAccumulated, setVacationAccumulated] = useState(0);
  const [vacationQuotaCurrentYear, setVacationQuotaCurrentYear] = useState(10);
  const [vacationQuotaTotal, setVacationQuotaTotal] = useState(10);
  const [vacationTaken, setVacationTaken] = useState(0);
  const [vacationRemaining, setVacationRemaining] = useState(10);

  // Add Employee Form States
  const [newEmpName, setNewEmpName] = useState('');
  const [newEmpPos, setNewEmpPos] = useState('');
  const [newEmpLoc, setNewEmpLoc] = useState('');
  const [newEmpVacation, setNewEmpVacation] = useState(30);
  const [showAddForm, setShowAddForm] = useState(false);

  // Quota Editing States
  const [editingEmpId, setEditingEmpId] = useState(null);
  const [editForm, setEditForm] = useState({ sick: 30, personal: 45, maternity: 90, vacation: 30, ordination: 120 });
  const [showBatchForm, setShowBatchForm] = useState(false);
  const [batchForm, setBatchForm] = useState({ sick: 30, personal: 45, maternity: 90, vacation: 30, ordination: 120 });

  // History Filter States
  const [historySearchName, setHistorySearchName] = useState('');
  const [historyFilterType, setHistoryFilterType] = useState('all');
  const [historyFilterStatus, setHistoryFilterStatus] = useState('all');
  const [historyFilterDateFrom, setHistoryFilterDateFrom] = useState('');
  const [historyFilterDateTo, setHistoryFilterDateTo] = useState('');
  const [historyViewMode, setHistoryViewMode] = useState('cards'); // 'cards' | 'table'

  // Keep role in sync with logged-in user
  useEffect(() => {
    if (!currentUser) return;
    if (currentUser.role === 'director') {
      setRole('director');
      setActiveTab('history');
      setHistoryFilterStatus('pending');
    }
  }, [currentUser]);

  // Public Holidays (loaded from localStorage, seeded with 2025 defaults)
  const [holidays, setHolidays] = useState(() => loadHolidays());

  const handleAddEmployee = async (e) => {
    e.preventDefault();
    if (!newEmpName.trim()) {
      alert('โปรดระบุชื่อ-นามสกุล');
      return;
    }

    const newId = employeesData.length > 0 ? Math.max(...employeesData.map(emp => emp.id)) + 1 : 1;
    const newEmp = {
      id: newId,
      name: newEmpName.trim(),
      position: newEmpPos.trim() || 'พนักงาน',
      location: newEmpLoc.trim() || 'ศูนย์การศึกษาพิเศษฯ',
      leaves: {
        all: createEmptyLeave(newEmpVacation),
        january: createEmptyLeave(newEmpVacation),
        february: createEmptyLeave(newEmpVacation),
        march: createEmptyLeave(newEmpVacation),
        april: createEmptyLeave(newEmpVacation),
        may: createEmptyLeave(newEmpVacation),
        june: createEmptyLeave(newEmpVacation),
        july: createEmptyLeave(newEmpVacation),
        august: createEmptyLeave(newEmpVacation),
        september: createEmptyLeave(newEmpVacation),
        october: createEmptyLeave(newEmpVacation),
        november: createEmptyLeave(newEmpVacation),
        december: createEmptyLeave(newEmpVacation)
      }
    };

    setLoading(true);
    try {
      if (supabaseConnected) {
        // Send to Supabase 'employees' table
        const res = await fetch(`${supabaseUrl}/rest/v1/${supabaseTable}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'apikey': supabaseKey,
            'Authorization': `Bearer ${supabaseKey}`
          },
          body: JSON.stringify({
            [supabaseColumns.id]: newId,
            [supabaseColumns.fullName]: newEmp.name,
            [supabaseColumns.position]: newEmp.position,
            [supabaseColumns.location]: newEmp.location
          })
        });
        if (!res.ok) throw new Error(await res.text());

        // Send to Supabase 'leave_balances' table
        await fetch(`${supabaseUrl}/rest/v1/leave_balances`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'apikey': supabaseKey,
            'Authorization': `Bearer ${supabaseKey}`
          },
          body: JSON.stringify({
            employee_id: newId,
            sick_remaining: 30,
            personal_remaining: 45,
            maternity_remaining: 90,
            vacation_remaining: newEmpVacation,
            ordination_remaining: 120
          })
        });

        await fetchSupabaseBalances();
      } else {
        // Local Save balance
        const updatedBals = { ...balances };
        updatedBals[newId] = {
          sick: 30,
          personal: 45,
          maternity: 90,
          vacation: newEmpVacation,
          ordination: 120
        };
        setBalances(updatedBals);
        localStorage.setItem('attendance_dashboard_leave_balances', JSON.stringify(updatedBals));
      }

      // Add to React state employeesData
      setEmployeesData(prev => [...prev, newEmp]);

      // Reset form fields
      setNewEmpName('');
      setNewEmpPos('');
      setNewEmpLoc('');
      setNewEmpVacation(30);
      setShowAddForm(false);
      alert('✅ เพิ่มบุคลากรใหม่เรียบร้อยแล้ว!');
    } catch (err) {
      alert(`❌ เพิ่มบุคลากรล้มเหลว: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteEmployee = async (empId, empName) => {
    if (!window.confirm(`🚨 ยืนยันการลบคุณ "${empName}" ออกจากระบบ? ประวัติการลา สถิติต่างๆ และข้อมูลในแดชบอร์ดจะถูกลบออกถาวร!`)) {
      return;
    }

    setLoading(true);
    try {
      if (supabaseConnected) {
        // Delete from Supabase 'employees' table
        const res = await fetch(`${supabaseUrl}/rest/v1/${supabaseTable}?${supabaseColumns.id}=eq.${empId}`, {
          method: 'DELETE',
          headers: {
            'apikey': supabaseKey,
            'Authorization': `Bearer ${supabaseKey}`
          }
        });
        if (!res.ok) throw new Error(await res.text());

        // Re-load balances and requests from Supabase
        await fetchSupabaseBalances();
        await fetchSupabaseRequests();
      } else {
        // Remove balance locally
        const updatedBals = { ...balances };
        delete updatedBals[empId];
        setBalances(updatedBals);
        localStorage.setItem('attendance_dashboard_leave_balances', JSON.stringify(updatedBals));

        // Remove leave requests matching this employee
        const updatedRequests = requests.filter(r => r.employee_id !== empId);
        setRequests(updatedRequests);
        localStorage.setItem('attendance_dashboard_leave_requests', JSON.stringify(updatedRequests));
      }

      // Remove from employeesData React state
      setEmployeesData(prev => prev.filter(emp => emp.id !== empId));
      alert('🗑️ ลบข้อมูลบุคลากรเรียบร้อยแล้ว!');
    } catch (err) {
      alert(`❌ ลบข้อมูลบุคลากรล้มเหลว: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleUpdateBalance = async (empId) => {
    setLoading(true);
    try {
      if (supabaseConnected) {
        const res = await fetch(`${supabaseUrl}/rest/v1/leave_balances?employee_id=eq.${empId}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            'apikey': supabaseKey,
            'Authorization': `Bearer ${supabaseKey}`
          },
          body: JSON.stringify({
            sick_remaining: parseFloat(editForm.sick) || 0,
            personal_remaining: parseFloat(editForm.personal) || 0,
            maternity_remaining: parseFloat(editForm.maternity) || 0,
            vacation_remaining: parseFloat(editForm.vacation) || 0,
            ordination_remaining: parseFloat(editForm.ordination) || 0
          })
        });
        if (!res.ok) throw new Error(await res.text());
        await fetchSupabaseBalances();
      } else {
        const updatedBals = { ...balances };
        updatedBals[empId] = {
          sick: parseFloat(editForm.sick) || 0,
          personal: parseFloat(editForm.personal) || 0,
          maternity: parseFloat(editForm.maternity) || 0,
          vacation: parseFloat(editForm.vacation) || 0,
          ordination: parseFloat(editForm.ordination) || 0
        };
        setBalances(updatedBals);
        localStorage.setItem('attendance_dashboard_leave_balances', JSON.stringify(updatedBals));
      }
      setEditingEmpId(null);
      alert('✅ อัปเดตสิทธิ์วันลาบุคลากรสำเร็จ!');
    } catch (err) {
      alert(`❌ อัปเดตสิทธิ์วันลาล้มเหลว: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleBatchUpdateBalances = async (e) => {
    e.preventDefault();
    if (!window.navigator.webdriver) {
      if (!window.confirm('🚨 ยืนยันกำหนดโควตาวันลาสะสมของบุคลากรทุกคนพร้อมกัน? ข้อมูลโควตาเดิมจะถูกแทนที่ใหม่')) {
        return;
      }
    }
    setLoading(true);
    try {
      if (supabaseConnected) {
        // Upsert all employees' leave balances
        const rows = employeesData.map(emp => ({
          employee_id: emp.id,
          sick_remaining: parseFloat(batchForm.sick) || 0,
          personal_remaining: parseFloat(batchForm.personal) || 0,
          maternity_remaining: parseFloat(batchForm.maternity) || 0,
          vacation_remaining: parseFloat(batchForm.vacation) || 0,
          ordination_remaining: parseFloat(batchForm.ordination) || 0
        }));

        const res = await fetch(`${supabaseUrl}/rest/v1/leave_balances`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'apikey': supabaseKey,
            'Authorization': `Bearer ${supabaseKey}`,
            'Prefer': 'resolution=merge-duplicates'
          },
          body: JSON.stringify(rows)
        });
        if (!res.ok) throw new Error(await res.text());
        await fetchSupabaseBalances();
      } else {
        const updatedBals = { ...balances };
        employeesData.forEach(emp => {
          updatedBals[emp.id] = {
            sick: parseFloat(batchForm.sick) || 0,
            personal: parseFloat(batchForm.personal) || 0,
            maternity: parseFloat(batchForm.maternity) || 0,
            vacation: parseFloat(batchForm.vacation) || 0,
            ordination: parseFloat(batchForm.ordination) || 0
          };
        });
        setBalances(updatedBals);
        localStorage.setItem('attendance_dashboard_leave_balances', JSON.stringify(updatedBals));
      }
      setShowBatchForm(false);
      alert('✅ ปรับปรุงโควตาวันลาของทุกคนเรียบร้อยแล้ว!');
    } catch (err) {
      alert(`❌ ปรับปรุงโควตาวันลาล้มเหลว: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  // Director feedback state
  const [directorComment, setDirectorComment] = useState('');
  const [directorComments, setDirectorComments] = useState({});

  // Lightweight inline toast (replaces blocking alert() on director actions)
  const [toast, setToast] = useState(null);
  const showToast = (type, text) => setToast({ type, text });
  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 2800);
    return () => clearTimeout(timer);
  }, [toast]);

  // Requests whose approve/reject is still syncing to the server (UI is already updated)
  const [syncingIds, setSyncingIds] = useState([]);

  // Cancel a leave request (requester only, pending or approved)
  const handleCancelRequest = async (reqId) => {
    const reqToCancel = requests.find(r => r.id === reqId);
    if (!reqToCancel) return;

    if (!safeConfirm('🚫 ยืนยันการยกเลิกใบลานี้? การดำเนินการนี้ไม่สามารถกู้คืนได้')) return;
    setLoading(true);
    try {
      if (supabaseConnected) {
        const res = await fetch(`${supabaseUrl}/rest/v1/leave_requests?id=eq.${reqId}`, {
          method: 'PATCH',
          headers: {
            'apikey': supabaseKey,
            'Authorization': `Bearer ${supabaseKey}`,
            'Content-Type': 'application/json',
            'Prefer': 'return=representation'
          },
          body: JSON.stringify({ status: 'cancelled' })
        });
        if (!res.ok) throw new Error(await res.text());

        // Refund balance if it was already approved
        if (reqToCancel.status === 'approved') {
          const balKey = getBalanceField(reqToCancel.leave_type);
          const currentEmpBal = balances[reqToCancel.employee_id] || { sick: 30, personal: 45, maternity: 90, vacation: 30, ordination: 120 };
          const newBalVal = currentEmpBal[balKey] + reqToCancel.days;
          
          const colMap = {
            sick: 'sick_remaining',
            personal: 'personal_remaining',
            maternity: 'maternity_remaining',
            vacation: 'vacation_remaining',
            ordination: 'ordination_remaining'
          };
          
          await fetch(`${supabaseUrl}/rest/v1/leave_balances?employee_id=eq.${reqToCancel.employee_id}`, {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              'apikey': supabaseKey,
              'Authorization': `Bearer ${supabaseKey}`
            },
            body: JSON.stringify({ [colMap[balKey]]: newBalVal })
          });
        }
        await fetchSupabaseRequests();
        await fetchSupabaseBalances();
      } else {
        const updatedList = requests.map(r => r.id === reqId ? { ...r, status: 'cancelled' } : r);
        setRequests(updatedList);
        localStorage.setItem('attendance_dashboard_leave_requests', JSON.stringify(updatedList));

        // Refund balance locally
        if (reqToCancel.status === 'approved') {
          const balKey = getBalanceField(reqToCancel.leave_type);
          const updatedBals = { ...balances };
          if (!updatedBals[reqToCancel.employee_id]) {
            updatedBals[reqToCancel.employee_id] = { sick: 30, personal: 45, maternity: 90, vacation: 30, ordination: 120 };
          }
          updatedBals[reqToCancel.employee_id][balKey] += reqToCancel.days;
          setBalances(updatedBals);
          localStorage.setItem('attendance_dashboard_leave_balances', JSON.stringify(updatedBals));
        }
      }
      safeAlert('✅ ยกเลิกใบลาเรียบร้อยแล้ว (คืนสิทธิ์วันลาเรียบร้อย)');
    } catch (err) {
      safeAlert(`❌ ยกเลิกใบลาล้มเหลว: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  // REST API calls to Supabase for requests
  const fetchSupabaseRequests = async (overrideUrl, overrideKey) => {
    try {
      const currentUrl = overrideUrl || supabaseUrl || getSupabaseConfig()?.url;
      const currentKey = overrideKey || supabaseKey || getSupabaseConfig()?.key;
      if (!currentUrl || !currentKey) return;

      const headers = {
        'apikey': currentKey,
        'Authorization': `Bearer ${currentKey}`
      };
      const since = new Date();
      since.setFullYear(since.getFullYear() - 2);

      const cols = [
        'id', 'employee_id', 'employee_name', 'position', 'location',
        'leave_type', 'start_date', 'end_date', 'days', 'reason',
        'phone', 'address', 'status', 'director_comment', 'created_at',
        'vacation_accumulated', 'vacation_quota_current_year', 'vacation_quota_total',
        'vacation_taken', 'vacation_remaining'
      ].join(',');
      const base = `${currentUrl}/rest/v1/leave_requests?select=${cols}&order=created_at.desc&limit=200`;

      let response = await fetch(
        `${base}&created_at=gte.${encodeURIComponent(since.toISOString())}`, { headers }
      );
      if (!response.ok) {
        const baseCols = 'id,employee_id,employee_name,position,location,leave_type,start_date,end_date,days,reason,phone,address,status,director_comment,created_at';
        response = await fetch(
          `${currentUrl}/rest/v1/leave_requests?select=${baseCols}&order=created_at.desc&limit=200&created_at=gte.${encodeURIComponent(since.toISOString())}`,
          { headers }
        );
      }
      if (!response.ok) {
        const baseCols = 'id,employee_id,employee_name,position,location,leave_type,start_date,end_date,days,reason,phone,address,status,director_comment,created_at';
        response = await fetch(
          `${currentUrl}/rest/v1/leave_requests?select=${baseCols}&order=created_at.desc&limit=200`,
          { headers }
        );
      }
      if (response.ok) {
        const data = await response.json();
        setRequests(data);
        try {
          localStorage.setItem('attendance_dashboard_leave_requests', JSON.stringify(data));
        } catch (_) {}
      }
    } catch (e) {
      console.error("Failed to load Supabase leave requests", e);
    }
    setRequestsFetched(true);
  };

  // REST API calls to Supabase for balances
  const fetchSupabaseBalances = async (overrideUrl, overrideKey) => {
    try {
      const currentUrl = overrideUrl || supabaseUrl || getSupabaseConfig()?.url;
      const currentKey = overrideKey || supabaseKey || getSupabaseConfig()?.key;
      if (!currentUrl || !currentKey) return;

      const balCols = 'employee_id,sick_remaining,personal_remaining,' +
        'maternity_remaining,vacation_remaining,ordination_remaining';
      const headers = {
        'apikey': currentKey,
        'Authorization': `Bearer ${currentKey}`
      };
      let response = await fetch(`${currentUrl}/rest/v1/leave_balances?select=${balCols}`, { headers });
      if (!response.ok && response.status === 400) {
        response = await fetch(`${currentUrl}/rest/v1/leave_balances?select=*`, { headers });
      }
      if (response.ok) {
        const data = await response.json();
        const balMap = {};
        data.forEach(b => {
          balMap[b.employee_id] = {
            sick: b.sick_remaining,
            personal: b.personal_remaining,
            maternity: b.maternity_remaining,
            vacation: b.vacation_remaining,
            ordination: b.ordination_remaining
          };
        });
        setBalances(balMap);
        try {
          localStorage.setItem('attendance_dashboard_leave_balances', JSON.stringify(balMap));
        } catch (_) {}
      }
    } catch (e) {
      console.error("Failed to load Supabase balances", e);
    }
  };

  // Silent Database Loader for background polling
  const loadDatabaseSilently = async (overrideCfg) => {
    try {
      const cfg = overrideCfg || (supabaseUrl && supabaseKey ? { url: supabaseUrl, key: supabaseKey } : getSupabaseConfig());
      if (cfg && cfg.url && cfg.key) {
        await fetchSupabaseRequests(cfg.url, cfg.key);
      }
    } catch (e) {
      console.warn("Silent reload of leave requests failed", e);
    }
  };

  // General Database Loader (Local or Supabase)
  const loadDatabase = async (overrideCfg) => {
    // 1. Immediately hydrate from cache so the user never sees an empty screen / endless spinner
    try {
      const localReqs = localStorage.getItem('attendance_dashboard_leave_requests');
      if (localReqs) {
        const parsed = JSON.parse(localReqs);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setRequests(parsed);
        }
      }
      const localBals = localStorage.getItem('attendance_dashboard_leave_balances');
      if (localBals) {
        setBalances(JSON.parse(localBals));
      }
    } catch (_) {}

    setLoading(true);
    try {
      const cfg = overrideCfg || (supabaseUrl && supabaseKey ? { url: supabaseUrl, key: supabaseKey } : getSupabaseConfig());
      if (cfg && cfg.url && cfg.key) {
        // Fetch from Supabase
        await fetchSupabaseRequests(cfg.url, cfg.key);
        await fetchSupabaseBalances(cfg.url, cfg.key);
      } else {
        // Load from LocalStorage
        const localReqs = localStorage.getItem('attendance_dashboard_leave_requests');
        if (localReqs) {
          setRequests(JSON.parse(localReqs));
        } else {
          setRequests([]);
        }

        const localBals = localStorage.getItem('attendance_dashboard_leave_balances');
        if (localBals) {
          setBalances(JSON.parse(localBals));
        } else {
          // Initialize empty balances for all employees
          const initBals = {};
          employeesData.forEach(emp => {
            initBals[emp.id] = {
              sick: 30,
              personal: 45,
              maternity: 90,
              vacation: emp.leaves?.vacation?.remaining !== undefined ? emp.leaves.vacation.remaining : 30,
              ordination: 120
            };
          });
          setBalances(initBals);
          localStorage.setItem('attendance_dashboard_leave_balances', JSON.stringify(initBals));
        }
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  // Load configs and initial databases
  useEffect(() => {
    // 1. Load Supabase credentials
    const savedSupabase = localStorage.getItem('attendance_dashboard_supabase_config');
    let config = { url: '', key: '' };
    if (savedSupabase) {
      try {
        const parsed = JSON.parse(savedSupabase);
        if (parsed.url && parsed.key && !parsed.url.includes('obxgfqztkbmoqyicjjuk')) config = parsed;
      } catch (e) {}
    }
    if (!config.url || !config.key) {
      config = getSupabaseConfig();
    }
    const hasSupabase = !!(config.url && config.key);
    setSupabaseUrl(config.url);
    setSupabaseKey(config.key);
    setSupabaseConnected(hasSupabase);

    // 2. Load Telegram configurations
    const savedTelegramToken = localStorage.getItem('leave_telegram_bot_token') || '';
    const savedTelegramChatId = localStorage.getItem('leave_telegram_chat_id') || '';
    setTelegramToken(savedTelegramToken);
    setTelegramChatId(savedTelegramChatId);

    // 3. Load Leave Database (Local or Supabase)
    loadDatabase(config);

    // 4. Polling for live updates (runs every 60s while tab is visible)
    let timer = null;
    const startPolling = () => {
      if (timer === null) timer = setInterval(() => loadDatabaseSilently(config), 60000);
    };
    const stopPolling = () => {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    };
    const handleVisibility = () => {
      if (document.hidden) {
        stopPolling();
      } else {
        loadDatabaseSilently(config);
        startPolling();
      }
    };
    if (!document.hidden) startPolling();
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      stopPolling();
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  // Auto-calculate detailed leave statistics
  useEffect(() => {
    if (!selectedEmployeeId) {
      setLastLeaveType('');
      setLastLeaveStartDate('');
      setLastLeaveEndDate('');
      setLastLeaveDays('');
      
      setVacationAccumulated(0);
      setVacationQuotaCurrentYear(10);
      setVacationQuotaTotal(10);
      setVacationTaken(0);
      setVacationRemaining(10);
      return;
    }

    const empIdStr = String(selectedEmployeeId);
    
    // 1. Calculate last leave (from approved requests)
    const empRequests = requests
      .filter(r => String(r.employee_id) === empIdStr && ['ลาป่วย', 'ลากิจ', 'ลาคลอด'].includes(r.leave_type))
      .sort((a, b) => new Date(b.created_at || b.start_date) - new Date(a.created_at || a.start_date));

    if (empRequests.length > 0) {
      const lastReq = empRequests[0];
      setLastLeaveType(lastReq.leave_type === 'ลาป่วย' ? 'ป่วย' : lastReq.leave_type === 'ลากิจ' ? 'กิจส่วนตัว' : 'คลอดบุตร');
      setLastLeaveStartDate(lastReq.start_date || '');
      setLastLeaveEndDate(lastReq.end_date || '');
      setLastLeaveDays(lastReq.days || '');
    } else {
      setLastLeaveType('');
      setLastLeaveStartDate('');
      setLastLeaveEndDate('');
      setLastLeaveDays('');
    }

    // 2. Calculate vacation leave statistics
    const balObj = balances[empIdStr] || { vacation: 10 };
    const currentVacationBal = balObj.vacation || 0;
    
    // Default current year quota is 10 days
    const currentYearQuota = 10;
    const accumulated = Math.max(0, currentVacationBal - currentYearQuota);
    const totalQuota = accumulated + currentYearQuota;

    // Calculate vacation taken so far this year
    const vacationHistory = requests.filter(r => 
      String(r.employee_id) === empIdStr && 
      r.status === 'approved' && 
      r.leave_type?.startsWith('ลาพักผ่อน')
    );
    const totalTaken = vacationHistory.reduce((sum, r) => sum + parseFloat(r.days || 0), 0);
    const remaining = totalQuota - totalTaken;

    setVacationAccumulated(accumulated);
    setVacationQuotaCurrentYear(currentYearQuota);
    setVacationQuotaTotal(totalQuota);
    setVacationTaken(totalTaken);
    setVacationRemaining(remaining);
  }, [selectedEmployeeId, leaveType, requests, balances]);

  // Save Settings callback
  const handleSaveSettings = (e) => {
    e.preventDefault();
    localStorage.setItem('leave_telegram_bot_token', telegramToken.trim());
    localStorage.setItem('leave_telegram_chat_id', telegramChatId.trim());
    localStorage.setItem('leave_email_script_url', emailScriptUrl.trim());
    
    // Also update Supabase config
    const saved = localStorage.getItem('attendance_dashboard_supabase_config') || '{}';
    try {
      const parsed = JSON.parse(saved);
      parsed.url = supabaseUrl.trim();
      parsed.key = supabaseKey.trim();
      localStorage.setItem('attendance_dashboard_supabase_config', JSON.stringify(parsed));
      setSupabaseConnected(!!(parsed.url && parsed.key));
    } catch (e) {}

    alert('💾 บันทึกการตั้งค่าระบบเรียบร้อยแล้ว!');
  };

  // Working day calculator — skips weekends AND Thai public holidays
  const calculatedDaysCount = useMemo(() => {
    const rawCount = countWorkingDays(startDate, endDate, holidays);
    if (rawCount === 1 && (leaveTimeSlot === 'morning' || leaveTimeSlot === 'afternoon')) {
      return 0.5;
    }
    return rawCount;
  }, [startDate, endDate, holidays, leaveTimeSlot]);

  // Number of public holidays that fall on weekdays in the selected range
  const holidaysInRange = useMemo(() => {
    if (!startDate || !endDate) return [];
    const s = new Date(startDate);
    const e = new Date(endDate);
    return holidays.filter(h => {
      const d = new Date(h.date);
      const dow = d.getDay();
      return d >= s && d <= e && dow !== 0 && dow !== 6;
    });
  }, [startDate, endDate, holidays]);

  const selectedEmployee = useMemo(() => {
    return employeesData.find(emp => String(emp.id) === String(selectedEmployeeId)) || null;
  }, [selectedEmployeeId, employeesData]);

  // Current balance for selected employee
  const currentBalance = useMemo(() => {
    if (!selectedEmployeeId) return null;
    const defaultBal = { sick: 30, personal: 45, maternity: 90, vacation: 30, ordination: 120 };
    return balances[selectedEmployeeId] || defaultBal;
  }, [selectedEmployeeId, balances]);

  const formatLeaveType = (type) => {
    if (!type) return '-';
    const map = {
      sick: 'ลาป่วย',
      personal: 'ลากิจส่วนตัว',
      vacation: 'ลาพักผ่อน',
      maternity: 'ลาคลอดบุตร',
      wifeAssist: 'ลาไปช่วยเหลือภริยาที่คลอดบุตร',
      ordination: 'ลาอุปสมบท / พิธีฮัจญ์',
      military: 'ลาระดมพล / ทหาร',
    };
    return map[type] || type;
  };

  const getBalanceField = (type) => {
    if (!type) return 'sick';
    if (type.startsWith('ลาป่วย') || type === 'sick') return 'sick';
    if (type.startsWith('ลากิจ') || type === 'personal') return 'personal';
    if (type.startsWith('ลาคลอด') || type === 'maternity') return 'maternity';
    if (type.startsWith('ลาพักผ่อน') || type === 'vacation') return 'vacation';
    if (type.startsWith('ลาอุปสมบท') || type === 'ordination') return 'ordination';
    return 'sick';
  };

  // ── Opening one request from the Telegram button (?view=leave&request=<id>) ──
  const [focusRequestId, setFocusRequestId] = useState(() => readRequestIdFromSearch(window.location.search));
  const [highlightRequestId, setHighlightRequestId] = useState(null);
  const [focusNotice, setFocusNotice] = useState('');

  useEffect(() => {
    if (!focusRequestId) return;
    // Decide on the fresh list only: the cached one may still call a request
    // pending that the director has since approved.
    if (supabaseConnected && !requestsFetched) return;
    const onlyPending = role === 'director' || currentUser?.role === 'director';
    const { state, request } = resolveRequestFocus(requests, focusRequestId, { onlyPending });
    if (state === 'none' || state === 'waiting') return;
    // Every outcome is shown on the list tab - an admin's page opens on the
    // balances tab, where a note would go unseen. The list is the fresh one
    // (see above), so "missing" is final too.
    setActiveTab('history');
    if (state === 'missing') {
      setFocusNotice('⚠️ ไม่พบคำขอลาจากลิงก์นี้ — อาจถูกยกเลิกหรือลบไปแล้ว');
    } else if (state === 'decided') {
      const statusText = ({ approved: 'อนุมัติแล้ว', rejected: 'ไม่อนุมัติ', cancelled: 'ยกเลิกคำขอ' })[request.status] || request.status;
      setFocusNotice(`ℹ️ คำขอลาของ ${request.employee_name} ได้รับการพิจารณาแล้ว (${statusText})`);
    } else {
      setFocusNotice('');
      const id = String(request.id);
      setHighlightRequestId(id);
      setTimeout(() => {
        const el = document.querySelector(`[data-request-id="${CSS.escape(id)}"]`);
        el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 400);
    }
    setFocusRequestId(null);
    try {
      window.history.replaceState(null, '', window.location.pathname + searchWithoutRequest(window.location.search));
    } catch { /* address bar update is cosmetic */ }
  }, [focusRequestId, requests, requestsFetched, supabaseConnected, role, currentUser]);

  // Settings (bot token, chat id) can arrive from the cloud after this page
  // mounted; pick them up so the settings form and notifications agree.
  useEffect(() => {
    const onRestored = () => {
      setTelegramToken(localStorage.getItem('leave_telegram_bot_token') || '');
      setTelegramChatId(localStorage.getItem('leave_telegram_chat_id') || '');
      setEmailScriptUrl(localStorage.getItem('leave_email_script_url') || '');
    };
    window.addEventListener('app-settings-restored', onRestored);
    return () => window.removeEventListener('app-settings-restored', onRestored);
  }, []);

  // Telegram notifications. The token and chat id are read again at send time:
  // they arrive from the cloud settings, possibly after this page has mounted,
  // and a notification skipped for that reason used to vanish without a trace.
  const getTelegramTarget = () => ({
    token: (telegramToken || localStorage.getItem('leave_telegram_bot_token') || '').trim(),
    chatId: (telegramChatId || localStorage.getItem('leave_telegram_chat_id') || '').trim(),
  });

  const postTelegram = async ({ text, reply_markup }) => {
    const { token, chatId } = getTelegramTarget();
    if (!token || !chatId) {
      console.warn('Telegram notification not sent: bot token or chat id is not set');
      return false;
    }
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML', reply_markup })
      });
      if (!res.ok) console.error('Telegram notification rejected', res.status, await res.text());
      return res.ok;
    } catch (e) {
      console.error('Failed to send Telegram notification', e);
      return false;
    }
  };

  const sendTelegramNotification = (req) =>
    postTelegram(buildNewLeaveRequestMessage(req, { appUrl: PUBLIC_APP_URL, formatDate: formatDateThai }));

  const sendStatusUpdateNotification = (req) =>
    postTelegram(buildLeaveStatusMessage(req, { appUrl: PUBLIC_APP_URL, formatDate: formatDateThai }));

  const handlePreviewForm = () => {
    setFormError('');
    if (!selectedEmployeeId) {
      setFormError('❌ โปรดเลือกชื่อผู้ขอลา');
      return;
    }
    if (!startDate || !endDate) {
      setFormError('❌ โปรดระบุช่วงวันที่เริ่มและสิ้นสุดการลา');
      return;
    }
    if (calculatedDaysCount <= 0) {
      setFormError('❌ จำนวนวันลาต้องมากกว่า 0 วันทำการ (และไม่ใช่วันหยุดเสาร์-อาทิตย์)');
      return;
    }

    const finalLeaveType = leaveTimeSlot === 'morning' 
      ? `${leaveType} (ครึ่งวันเช้า)` 
      : leaveTimeSlot === 'afternoon' 
      ? `${leaveType} (ครึ่งวันบ่าย)` 
      : leaveType;

    const tempRequest = {
      id: `temp-preview`,
      employee_id: selectedEmployee?.id || selectedEmployeeId,
      employee_name: selectedEmployee?.name || '',
      position: selectedEmployee?.position || '',
      location: selectedEmployee?.location || '',
      leave_type: finalLeaveType,
      start_date: startDate,
      end_date: endDate,
      days: calculatedDaysCount,
      reason: reason.trim() || 'ยื่นคำขอลาออนไลน์เพื่อประกอบการพิจารณา',
      phone: phone.trim() || '-',
      address: address.trim() || '-',
      attachment_url: attachmentPreview || (attachmentName ? `file://${attachmentName}` : null),
      status: 'pending',
      director_comment: '',
      created_at: new Date().toISOString(),

      // Detailed Form Columns
      last_leave_type: ['ลาป่วย', 'ลากิจ', 'ลาคลอด'].includes(leaveType) ? lastLeaveType || null : null,
      last_leave_start_date: ['ลาป่วย', 'ลากิจ', 'ลาคลอด'].includes(leaveType) && lastLeaveStartDate ? lastLeaveStartDate : null,
      last_leave_end_date: ['ลาป่วย', 'ลากิจ', 'ลาคลอด'].includes(leaveType) && lastLeaveEndDate ? lastLeaveEndDate : null,
      last_leave_days: ['ลาป่วย', 'ลากิจ', 'ลาคลอด'].includes(leaveType) && lastLeaveDays ? parseFloat(lastLeaveDays) : null,

      vacation_accumulated: leaveType === 'ลาพักผ่อน' ? parseFloat(vacationAccumulated) || 0 : null,
      vacation_quota_current_year: leaveType === 'ลาพักผ่อน' ? parseFloat(vacationQuotaCurrentYear) || 0 : null,
      vacation_quota_total: leaveType === 'ลาพักผ่อน' ? parseFloat(vacationQuotaTotal) || 0 : null,
      vacation_taken: leaveType === 'ลาพักผ่อน' ? parseFloat(vacationTaken) || 0 : null,
      vacation_remaining: leaveType === 'ลาพักผ่อน' ? parseFloat(vacationRemaining) || 0 : null
    };

    setActivePrintRequest(tempRequest);
  };

  // Form Submit handler
  const handleSubmitLeave = async (e) => {
    e.preventDefault();
    setFormError('');
    setFormSuccess('');

    if (!selectedEmployeeId || !selectedEmployee) {
      setFormError('❌ โปรดเลือกชื่อผู้ขอลาให้ถูกต้อง (ไม่พบข้อมูลในระบบ)');
      return;
    }
    if (!startDate || !endDate) {
      setFormError('❌ โปรดระบุช่วงวันที่เริ่มและสิ้นสุดการลา');
      return;
    }
    if (calculatedDaysCount <= 0) {
      setFormError('❌ จำนวนวันลาต้องมากกว่า 0 วันทำการ (และไม่ใช่วันหยุดเสาร์-อาทิตย์)');
      return;
    }
    if (applicantEmail.trim() && !isValidEmail(applicantEmail)) {
      setFormError('❌ รูปแบบอีเมลไม่ถูกต้อง กรุณาตรวจสอบอีเมลส่วนตัวที่ใช้รับใบลาที่อนุมัติแล้ว');
      return;
    }
    if (applicantEmail.trim()) {
      try { localStorage.setItem('leave_applicant_email', applicantEmail.trim()); } catch { /* storage full */ }
    }

    const balKey = getBalanceField(leaveType);
    const balanceRemaining = currentBalance[balKey];
    if (calculatedDaysCount > balanceRemaining) {
      setFormError(`❌ จำนวนวันลาพักผ่อน/ลานี้ เกินจากสิทธิ์คงเหลือของคุณ (คงเหลือสิทธิ์ ${balanceRemaining} วัน)`);
      return;
    }

    const finalLeaveType = leaveTimeSlot === 'morning'
      ? `${leaveType} (ครึ่งวันเช้า)`
      : leaveTimeSlot === 'afternoon'
      ? `${leaveType} (ครึ่งวันบ่าย)`
      : leaveType;

    // The attachment goes to Cloudinary and only its URL is stored. Writing the base64
    // preview into the row instead is what pushed leave_requests to 47 MB and drained
    // the egress quota. A failed upload stops the submit rather than silently falling
    // back to base64 — the person can retry, or remove the file and send without it.
    let uploadedAttachmentUrl = null;
    if (attachmentFile) {
      setLoading(true);
      try {
        uploadedAttachmentUrl = await uploadAttachment(attachmentFile);
      } catch (err) {
        setLoading(false);
        setFormError(
          `❌ อัปโหลดเอกสารแนบไม่สำเร็จ: ${err.message} — ` +
          'ลองใหม่อีกครั้ง หรือกดลบไฟล์แนบออกแล้วส่งใบลาโดยไม่มีเอกสารแนบ'
        );
        return;
      }
      setLoading(false);
    } else if (attachmentName) {
      uploadedAttachmentUrl = `file://${attachmentName}`;
    }

    const approvalToken = generateApprovalToken();
    const enrichedReason = `${reason.trim()} ${applicantEmail.trim() ? `[EMAIL:${applicantEmail.trim()}]` : ''} [TOKEN:${approvalToken}]`.trim();

    const newRequest = {
      id: supabaseConnected ? undefined : generateLocalLeaveId(),
      employee_id: selectedEmployee?.id || selectedEmployeeId,
      employee_name: selectedEmployee?.name || '',
      position: selectedEmployee?.position || '',
      location: selectedEmployee?.location || '',
      leave_type: finalLeaveType,
      start_date: startDate,
      end_date: endDate,
      days: calculatedDaysCount,
      reason: enrichedReason,
      phone: phone.trim(),
      address: address.trim(),
      attachment_url: uploadedAttachmentUrl,
      status: 'pending',
      director_comment: '',
      created_at: new Date().toISOString(),

      // Detailed Form Columns
      last_leave_type: ['ลาป่วย', 'ลากิจ', 'ลาคลอด'].includes(leaveType) ? lastLeaveType || null : null,
      last_leave_start_date: ['ลาป่วย', 'ลากิจ', 'ลาคลอด'].includes(leaveType) && lastLeaveStartDate ? lastLeaveStartDate : null,
      last_leave_end_date: ['ลาป่วย', 'ลากิจ', 'ลาคลอด'].includes(leaveType) && lastLeaveEndDate ? lastLeaveEndDate : null,
      last_leave_days: ['ลาป่วย', 'ลากิจ', 'ลาคลอด'].includes(leaveType) && lastLeaveDays ? parseFloat(lastLeaveDays) : null,

      vacation_accumulated: leaveType === 'ลาพักผ่อน' ? parseFloat(vacationAccumulated) || 0 : null,
      vacation_quota_current_year: leaveType === 'ลาพักผ่อน' ? parseFloat(vacationQuotaCurrentYear) || 0 : null,
      vacation_quota_total: leaveType === 'ลาพักผ่อน' ? parseFloat(vacationQuotaTotal) || 0 : null,
      vacation_taken: leaveType === 'ลาพักผ่อน' ? parseFloat(vacationTaken) || 0 : null,
      vacation_remaining: leaveType === 'ลาพักผ่อน' ? parseFloat(vacationRemaining) || 0 : null
    };

    setLoading(true);
    // The row as stored: in Supabase mode its id is assigned by the database,
    // and the Telegram button links to that id.
    let notifyItem = newRequest;
    try {
      if (supabaseConnected) {
        // Save request on Supabase — fallback: ถ้า column ไม่มีใน DB ให้ retry เฉพาะ column หลัก
        const postHeaders = {
          'Content-Type': 'application/json',
          'apikey': supabaseKey,
          'Authorization': `Bearer ${supabaseKey}`,
          'Prefer': 'return=representation'
        };
        const supabaseRequest = {
          ...newRequest,
          employee_id: isUuidValue(newRequest.employee_id) ? newRequest.employee_id : null
        };
        let res = await fetch(`${supabaseUrl}/rest/v1/leave_requests`, {
          method: 'POST',
          headers: postHeaders,
          body: JSON.stringify(supabaseRequest)
        });
        // ถ้า column ไม่มีใน schema ให้ retry ด้วย payload เฉพาะ column หลัก
        if (!res.ok) {
          const errText = await res.text();
          let errObj = {};
          try { errObj = JSON.parse(errText); } catch (_) {}
          if (res.status === 400 || errObj.code === 'PGRST204' || errObj.code === '42703') {
            // Retry with base columns only
            const baseRequest = {
              employee_id: supabaseRequest.employee_id,
              employee_name: newRequest.employee_name,
              position: newRequest.position,
              location: newRequest.location,
              leave_type: newRequest.leave_type,
              start_date: newRequest.start_date,
              end_date: newRequest.end_date,
              days: newRequest.days,
              reason: newRequest.reason,
              phone: newRequest.phone,
              address: newRequest.address,
              attachment_url: newRequest.attachment_url,
              status: newRequest.status,
              director_comment: newRequest.director_comment,
            };
            res = await fetch(`${supabaseUrl}/rest/v1/leave_requests`, {
              method: 'POST',
              headers: postHeaders,
              body: JSON.stringify(baseRequest)
            });
            if (!res.ok) throw new Error(await res.text());
          } else {
            throw new Error(errText);
          }
        }
        let savedItem = newRequest;
        try {
          const created = await res.json();
          if (Array.isArray(created) && created.length > 0) {
            savedItem = created[0];
          }
        } catch (_) {}
        notifyItem = { ...newRequest, ...savedItem };
        // Optimistically add new leave request to state so it appears immediately
        setRequests(prev => [savedItem, ...prev.filter(r => r.id !== savedItem.id && r.id !== newRequest.id)]);
        await fetchSupabaseRequests();
      } else {
        // Local Save
        const updatedList = [newRequest, ...requests];
        setRequests(updatedList);
        localStorage.setItem('attendance_dashboard_leave_requests', JSON.stringify(updatedList));
      }

      setFormSuccess('✅ ยื่นคำขอสำเร็จแล้ว! ระบบกำลังนำส่งเรื่องให้ผู้อำนวยการพิจารณา');
      sendTelegramNotification(notifyItem);

      // Trigger Director Email Notification
      try {
        fetch('/api/send-email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'send_director_notification',
            requestData: {
              id: newRequest.id,
              employee_name: newRequest.employee_name,
              position: newRequest.position,
              leave_type: newRequest.leave_type,
              start_date: newRequest.start_date,
              end_date: newRequest.end_date,
              days: newRequest.days,
              reason: reason.trim(),
              token: approvalToken,
              attachment_url: newRequest.attachment_url,
            }
          })
        }).catch(() => {});
      } catch {}

      // Clear Form fields
      setReason('');
      setStartDate('');
      setEndDate('');
      setPhone('');
      setAddress('');
      setAttachmentName('');
      setLeaveTimeSlot('full');
    } catch (err) {
      setFormError(`❌ ยื่นใบลาล้มเหลว: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  // Director Action (Approve / Reject)
  // Optimistic: the card flips to its new status immediately, the server call runs in the
  // background, and only a failure rolls the card back. No confirm()/alert() round trips.
  // ── Signing a decision ──
  // Approve / reject first opens the signature pad; the decision is recorded
  // only once the signature itself has been saved, so no decision goes out
  // unsigned. One record per request in app_state (see leaveSignature.js).
  const [signTarget, setSignTarget] = useState(null); // { requestId, status }

  const handleSignedDecision = async (image) => {
    const { requestId, status } = signTarget;
    const record = buildSignatureRecord({
      image,
      status,
      signerName: currentUser?.displayName || '',
      signedAt: new Date().toISOString(),
    });
    const saved = await setAppState(signatureStateKey(requestId), record);
    if (!saved) throw new Error('บันทึกลายมือชื่อไม่สำเร็จ (เชื่อมต่อฐานข้อมูลไม่ได้) — ใบลายังไม่ถูกอนุมัติ กรุณาลองใหม่');
    setSignTarget(null);
    await handleUpdateStatus(requestId, status);
    // An approval goes to the requester by email: open the signed form, which
    // sends itself once it has rendered (see PrintableLeavePdf autoSendEmail).
    if (status === 'approved') {
      const target = requests.find(r => r.id === requestId);
      if (target) {
        setAutoEmailRequestId(requestId);
        setActivePrintRequest({ ...target, status: 'approved' });
      }
    }
  };

  const handleUpdateStatus = async (requestId, newStatus) => {
    const req = requests.find(r => r.id === requestId);
    if (!req || req.status === newStatus) return;
    if (syncingIds.includes(requestId)) return;

    const comment = (directorComments[requestId] !== undefined ? directorComments[requestId] : directorComment).trim();
    const updatedReq = { ...req, status: newStatus, director_comment: comment };
    const isApprove = newStatus === 'approved';
    const balKey = getBalanceField(req.leave_type);
    const empBal = balances[req.employee_id] || { ...DEFAULT_BALANCE };
    const newBalVal = Math.max(0, (empBal[balKey] || 0) - req.days);

    // 1) Paint the result right away
    const nextRequests = requests.map(r => (r.id === requestId ? updatedReq : r));
    const nextBalances = isApprove
      ? { ...balances, [req.employee_id]: { ...empBal, [balKey]: newBalVal } }
      : balances;

    setRequests(nextRequests);
    if (isApprove) setBalances(nextBalances);
    setDirectorComment('');
    setDirectorComments(prev => {
      const next = { ...prev };
      delete next[requestId];
      return next;
    });
    setSyncingIds(ids => [...ids, requestId]);
    showToast('success', isApprove
      ? `✅ อนุมัติใบลาของ ${req.employee_name} เรียบร้อยแล้ว`
      : `❌ บันทึกผล "ไม่อนุมัติ" ใบลาของ ${req.employee_name} แล้ว`);

    // 2) Persist in the background
    try {
      if (supabaseConnected) {
        const res = await fetch(`${supabaseUrl}/rest/v1/leave_requests?id=eq.${requestId}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            'apikey': supabaseKey,
            'Authorization': `Bearer ${supabaseKey}`
          },
          body: JSON.stringify({ status: newStatus, director_comment: comment })
        });
        if (!res.ok) throw new Error(await res.text());

        // Deduct balance on approval (fire-and-forget: the UI already shows the new balance)
        if (isApprove) {
          fetch(`${supabaseUrl}/rest/v1/leave_balances?employee_id=eq.${req.employee_id}`, {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              'apikey': supabaseKey,
              'Authorization': `Bearer ${supabaseKey}`
            },
            body: JSON.stringify({ [BALANCE_COLUMN_MAP[balKey]]: newBalVal })
          }).catch(e => console.error('Failed to update leave balance', e));
        }
      } else {
        localStorage.setItem('attendance_dashboard_leave_requests', JSON.stringify(nextRequests));

        if (isApprove) {
          localStorage.setItem('attendance_dashboard_leave_balances', JSON.stringify(nextBalances));
          // Also sync with master stats if it's local (Vite App context)
          // To count it in the monthly stats as well!
          syncStatsLocally(req.employee_id, req.leave_type, req.days, req.start_date);
        }
      }

      // Telegram must never hold up the click
      sendStatusUpdateNotification(updatedReq);

      // Email notification to applicant if email was provided
      try {
        const applicantEmailMatch = (req.reason || '').match(/\[EMAIL:(.*?)\]/);
        const appEmail = applicantEmailMatch ? applicantEmailMatch[1] : null;
        if (appEmail) {
          fetch('/api/send-email', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'send_applicant_approval_notification',
              requestData: {
                id: updatedReq.id,
                employee_name: updatedReq.employee_name,
                leave_type: updatedReq.leave_type,
                start_date: updatedReq.start_date,
                end_date: updatedReq.end_date,
                days: updatedReq.days,
                applicant_email: appEmail,
                status: newStatus,
                director_comment: comment,
              }
            })
          }).catch(() => {});
        }
      } catch {}
    } catch (err) {
      // Roll back just this request (other optimistic edits stay intact)
      setRequests(prev => prev.map(r => (r.id === requestId ? req : r)));
      if (isApprove) setBalances(prev => ({ ...prev, [req.employee_id]: empBal }));
      showToast('error', `❌ อัปเดตสถานะล้มเหลว: ${err.message}`);
    } finally {
      setSyncingIds(ids => ids.filter(id => id !== requestId));
    }
  };

  // Sync approved leave locally into the month stats in Vite app
  const syncStatsLocally = (empId, type, days, startDateStr) => {
    if (!startDateStr) return;
    try {
      const monthIndex = new Date(startDateStr).getMonth();
      const monthKeys = [
        'january', 'february', 'march', 'april', 'may', 'june',
        'july', 'august', 'september', 'october', 'november', 'december'
      ];
      const targetMonthKey = monthKeys[monthIndex];

      setEmployeesData(prev => prev.map(emp => {
        if (emp.id === empId) {
          const updatedEmp = { ...emp };
          const leaveField = getBalanceField(type);
          
          // Increment leaves counters
          if (updatedEmp.leaves && updatedEmp.leaves[targetMonthKey]) {
            const mLeave = updatedEmp.leaves[targetMonthKey];
            if (leaveField === 'sick') {
              mLeave.sick.count += 1;
              mLeave.sick.days += days;
            } else if (leaveField === 'personal') {
              mLeave.personal.count += 1;
              mLeave.personal.days += days;
            } else if (leaveField === 'vacation') {
              mLeave.vacation.count += 1;
              mLeave.vacation.days += days;
              mLeave.vacation.remaining = Math.max(0, mLeave.vacation.remaining - days);
            } else if (leaveField === 'maternity') {
              mLeave.maternity.count += 1;
              mLeave.maternity.days += days;
            } else if (leaveField === 'ordination') {
              mLeave.ordination.count += 1;
              mLeave.ordination.days += days;
            }
            
            // Recalculate monthly totals
            const sumDays = mLeave.sick.days + mLeave.vacation.days + mLeave.personal.days +
              mLeave.maternity.days + mLeave.wifeAssist.days + mLeave.ordination.days +
              mLeave.military.days + mLeave.study.days + mLeave.work.days +
              mLeave.follow.days + mLeave.rehab.days;
            const sumCount = mLeave.sick.count + mLeave.vacation.count + mLeave.personal.count +
              mLeave.maternity.count + mLeave.wifeAssist.count + mLeave.ordination.count;
            
            mLeave.total = { count: sumCount, days: parseFloat(sumDays.toFixed(1)) };
            
            // Recalculate accumulated overall
            const recalculateAccumulatedLeaves = (leavesByMonth) => {
              const accumulated = {
                sick: { count: 0, days: 0 },
                vacation: { count: 0, days: 0, remaining: 30 },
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
              
              monthKeys.forEach(mKey => {
                const m = leavesByMonth[mKey];
                if (!m) return;
                accumulated.sick.count += m.sick.count;
                accumulated.sick.days += m.sick.days;
                accumulated.vacation.count += m.vacation.count;
                accumulated.vacation.days += m.vacation.days;
                accumulated.personal.count += m.personal.count;
                accumulated.personal.days += m.personal.days;
                accumulated.absent += m.absent;
                accumulated.maternity.count += m.maternity.count;
                accumulated.maternity.days += m.maternity.days;
                accumulated.wifeAssist.count += m.wifeAssist.count;
                accumulated.wifeAssist.days += m.wifeAssist.days;
                accumulated.ordination.count += m.ordination.count;
                accumulated.ordination.days += m.ordination.days;
                accumulated.total.count += m.total.count;
                accumulated.total.days += m.total.days;
              });
              accumulated.vacation.remaining = parseFloat((30 - accumulated.vacation.days).toFixed(1));
              return accumulated;
            };
            
            updatedEmp.leaves.all = recalculateAccumulatedLeaves(updatedEmp.leaves);
          }
          return updatedEmp;
        }
        return emp;
      }));
    } catch (e) {}
  };

  // Helper formatting for Thai text
  const formatDateThai = (dateStr) => {
    if (!dateStr) return '';
    try {
      const date = new Date(dateStr);
      if (isNaN(date.getTime())) return dateStr;
      const months = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
      return `${date.getDate()} ${months[date.getMonth()]} ${date.getFullYear() + 543}`;
    } catch (e) {
      return dateStr;
    }
  };

  // Export filtered requests to CSV
  const exportToCSV = (data) => {
    if (!data || data.length === 0) { safeAlert('ไม่มีข้อมูลให้ export'); return; }
    const headers = ['วันที่ยื่น', 'ชื่อ-สกุล', 'ประเภทลา', 'วันที่เริ่มลา', 'วันที่สิ้นสุด', 'จำนวนวัน', 'เหตุผล', 'สถานะ', 'ความเห็น ผอ.'];
    const rows = data.map(req => [
      req.created_at ? new Date(req.created_at).toLocaleDateString('th-TH') : '',
      req.employee_name || '',
      req.leave_type || '',
      req.start_date ? new Date(req.start_date).toLocaleDateString('th-TH') : '',
      req.end_date ? new Date(req.end_date).toLocaleDateString('th-TH') : '',
      req.days || '',
      (req.reason || '').replace(/,/g, ' '),
      req.status === 'approved' ? 'อนุมัติแล้ว' : req.status === 'rejected' ? 'ไม่อนุมัติ' : 'รออนุมัติ',
      (req.director_comment || '').replace(/,/g, ' ')
    ]);
    const csvContent = '\uFEFF' + [headers, ...rows].map(r => r.map(v => `"${v}"`).join(',')).join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `leave_report_${new Date().toISOString().slice(0,10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  // Dashboard Stats Calculations
  const stats = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    const result = {
      pending: 0,
      todayLeavers: [],
      breakdown: { 'ลาป่วย': 0, 'ลากิจ': 0, 'ลาคลอด': 0, 'ลาพักผ่อน': 0, 'ลาอุปสมบท': 0 },
      frequent: []
    };

    requests.forEach(req => {
      if (req.status === 'pending') {
        result.pending++;
      }
      if (req.status === 'approved') {
        // Count total approved leaves by category (handles half-day suffixes like "ลาป่วย (ครึ่งวันเช้า)")
        const baseType = req.leave_type ? req.leave_type.split(' ')[0] : '';
        if (result.breakdown[baseType] !== undefined) {
          result.breakdown[baseType] += req.days;
        }

        // Today Check
        if (today >= req.start_date && today <= req.end_date) {
          result.todayLeavers.push(`${req.employee_name} (${req.leave_type})`);
        }
      }
    });

    // Compute frequent leavers
    const countMap = {};
    requests.forEach(req => {
      if (req.status === 'approved') {
        countMap[req.employee_name] = (countMap[req.employee_name] || 0) + req.days;
      }
    });
    result.frequent = Object.entries(countMap)
      .map(([name, days]) => ({ name, days }))
      .sort((a, b) => b.days - a.days)
      .slice(0, 5);

    return result;
  }, [requests]);

  // Sync role to switch default active tabs
  const handleRoleChange = (newRole) => {
    setRole(newRole);
    if (newRole === 'requester') {
      setActiveTab('form');
    } else if (newRole === 'director') {
      setActiveTab('history');
      setHistoryFilterStatus('pending');
      setHistoryFilterType('all');
      setHistorySearchName('');
      loadDatabaseSilently();
    } else {
      setActiveTab('dashboard');
    }
  };

  return (
    <div className="leave-system-container animate-fade-in">

      {/* Inline toast for director actions (non-blocking, replaces alert()) */}
      {toast && (
        <div className="no-print" style={{
          position: 'fixed',
          top: '20px',
          left: '50%',
          transform: 'translateX(-50%)',
          zIndex: 2000,
          padding: '12px 22px',
          borderRadius: '12px',
          fontWeight: 700,
          fontSize: '0.88rem',
          color: '#fff',
          background: toast.type === 'error' ? 'var(--red)' : 'var(--green)',
          boxShadow: '0 8px 24px rgba(0,0,0,0.35)',
          animation: 'fadeIn 0.18s ease'
        }}>
          {toast.text}
        </div>
      )}

      {/* Simulation Controls: Role Switcher & Storage Status */}
      {currentUser?.role === 'admin' && (
        <div className="no-print" style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          padding: '12px 20px',
          background: 'rgba(255,255,255,0.03)',
          border: '1px solid var(--border-color)',
          borderRadius: '14px',
          marginBottom: '24px',
          flexWrap: 'wrap',
          gap: '12px'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span style={{ fontSize: '0.85rem', fontWeight: 'bold', color: 'var(--text-muted)' }}>🎭 จำลองบทบาทผู้ใช้:</span>
            <div style={{ display: 'flex', gap: '4px', background: 'rgba(0,0,0,0.15)', padding: '4px', borderRadius: '10px' }}>
              <button 
                onClick={() => handleRoleChange('requester')} 
                style={{
                  padding: '6px 12px',
                  borderRadius: '8px',
                  border: 'none',
                  background: role === 'requester' ? 'linear-gradient(135deg, var(--primary) 0%, var(--secondary) 100%)' : 'transparent',
                  color: '#fff',
                  fontSize: '0.78rem',
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                👤 ผู้ยื่นใบลา
              </button>
              <button 
                onClick={() => handleRoleChange('director')} 
                style={{
                  padding: '6px 12px',
                  borderRadius: '8px',
                  border: 'none',
                  background: role === 'director' ? 'linear-gradient(135deg, var(--primary) 0%, var(--secondary) 100%)' : 'transparent',
                  color: '#fff',
                  fontSize: '0.78rem',
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                👑 ผู้อำนวยการ (ผอ.)
              </button>
              <button 
                onClick={() => handleRoleChange('admin')} 
                style={{
                  padding: '6px 12px',
                  borderRadius: '8px',
                  border: 'none',
                  background: role === 'admin' ? 'linear-gradient(135deg, var(--primary) 0%, var(--secondary) 100%)' : 'transparent',
                  color: '#fff',
                  fontSize: '0.78rem',
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                💼 งานบุคคล/แอดมิน
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span style={{
              display: 'inline-block',
              width: '8px',
              height: '8px',
              borderRadius: '50%',
              background: supabaseConnected ? 'var(--green)' : 'var(--yellow)',
              boxShadow: supabaseConnected ? '0 0 8px var(--green)' : '0 0 8px var(--yellow)'
            }}></span>
            <span style={{ fontSize: '0.78rem', fontWeight: 600, color: supabaseConnected ? 'var(--green)' : 'var(--yellow)' }}>
              {supabaseConnected ? 'Supabase Connected' : 'Local Sandbox Mode (LocalStorage)'}
            </span>
          </div>
        </div>
      )}

      {/* Internal Navigation Tabs */}
      <div className="no-print" style={{ display: 'flex', gap: '8px', marginBottom: '24px', borderBottom: '1px solid var(--border-color)', paddingBottom: '12px', flexWrap: 'wrap' }}>
        {role === 'requester' && (
          <>
            <button onClick={() => setActiveTab('form')} style={{ padding: '8px 16px', background: activeTab === 'form' ? 'rgba(159,122,234,0.1)' : 'transparent', border: activeTab === 'form' ? '1px solid rgba(159,122,234,0.3)' : 'none', color: activeTab === 'form' ? 'var(--primary)' : 'var(--text-muted)', borderRadius: '8px', fontWeight: 600, fontSize: '0.85rem', cursor: 'pointer' }}>📝 เขียนใบลา</button>
            <button onClick={() => setActiveTab('history')} style={{ padding: '8px 16px', background: activeTab === 'history' ? 'rgba(159,122,234,0.1)' : 'transparent', border: activeTab === 'history' ? '1px solid rgba(159,122,234,0.3)' : 'none', color: activeTab === 'history' ? 'var(--primary)' : 'var(--text-muted)', borderRadius: '8px', fontWeight: 600, fontSize: '0.85rem', cursor: 'pointer' }}>📋 ประวัติวันลาและสถานะ</button>
            <button onClick={() => setActiveTab('holidays')} style={{ padding: '8px 16px', background: activeTab === 'holidays' ? 'rgba(159,122,234,0.1)' : 'transparent', border: activeTab === 'holidays' ? '1px solid rgba(159,122,234,0.3)' : 'none', color: activeTab === 'holidays' ? 'var(--primary)' : 'var(--text-muted)', borderRadius: '8px', fontWeight: 600, fontSize: '0.85rem', cursor: 'pointer' }}>📅 ปฏิทินวันหยุด</button>
          </>
        )}
        {role === 'director' && (
          <>
            <button onClick={() => setActiveTab('history')} style={{ padding: '8px 16px', background: activeTab === 'history' ? 'rgba(159,122,234,0.1)' : 'transparent', border: activeTab === 'history' ? '1px solid rgba(159,122,234,0.3)' : 'none', color: activeTab === 'history' ? 'var(--primary)' : 'var(--text-muted)', borderRadius: '8px', fontWeight: 600, fontSize: '0.85rem', cursor: 'pointer' }}>⏳ รายการรออนุมัติ ({stats.pending})</button>
            <button onClick={() => setActiveTab('holidays')} style={{ padding: '8px 16px', background: activeTab === 'holidays' ? 'rgba(159,122,234,0.1)' : 'transparent', border: activeTab === 'holidays' ? '1px solid rgba(159,122,234,0.3)' : 'none', color: activeTab === 'holidays' ? 'var(--primary)' : 'var(--text-muted)', borderRadius: '8px', fontWeight: 600, fontSize: '0.85rem', cursor: 'pointer' }}>📅 ปฏิทินวันหยุด</button>
          </>
        )}
        {role === 'admin' && (
          <>
            <button onClick={() => setActiveTab('dashboard')} style={{ padding: '8px 16px', background: activeTab === 'dashboard' ? 'rgba(159,122,234,0.1)' : 'transparent', border: activeTab === 'dashboard' ? '1px solid rgba(159,122,234,0.3)' : 'none', color: activeTab === 'dashboard' ? 'var(--primary)' : 'var(--text-muted)', borderRadius: '8px', fontWeight: 600, fontSize: '0.85rem', cursor: 'pointer' }}>📊 แดชบอร์ดภาพรวมการลา</button>
            <button onClick={() => setActiveTab('balances')} style={{ padding: '8px 16px', background: activeTab === 'balances' ? 'rgba(159,122,234,0.1)' : 'transparent', border: activeTab === 'balances' ? '1px solid rgba(159,122,234,0.3)' : 'none', color: activeTab === 'balances' ? 'var(--primary)' : 'var(--text-muted)', borderRadius: '8px', fontWeight: 600, fontSize: '0.85rem', cursor: 'pointer' }}>🔒 จัดการโควตาวันลา</button>
            <button onClick={() => setActiveTab('history')} style={{ padding: '8px 16px', background: activeTab === 'history' ? 'rgba(159,122,234,0.1)' : 'transparent', border: activeTab === 'history' ? '1px solid rgba(159,122,234,0.3)' : 'none', color: activeTab === 'history' ? 'var(--primary)' : 'var(--text-muted)', borderRadius: '8px', fontWeight: 600, fontSize: '0.85rem', cursor: 'pointer' }}>📜 รายการคำขอทั้งหมด</button>
            <button onClick={() => setActiveTab('holidays')} style={{ padding: '8px 16px', background: activeTab === 'holidays' ? 'rgba(159,122,234,0.1)' : 'transparent', border: activeTab === 'holidays' ? '1px solid rgba(159,122,234,0.3)' : 'none', color: activeTab === 'holidays' ? 'var(--primary)' : 'var(--text-muted)', borderRadius: '8px', fontWeight: 600, fontSize: '0.85rem', cursor: 'pointer' }}>📅 ปฏิทินวันหยุด</button>
          </>
        )}
        {currentUser?.role === 'admin' && role !== 'requester' && (
          <button onClick={() => setActiveTab('settings')} style={{ padding: '8px 16px', background: activeTab === 'settings' ? 'rgba(159,122,234,0.1)' : 'transparent', border: activeTab === 'settings' ? '1px solid rgba(159,122,234,0.3)' : 'none', color: activeTab === 'settings' ? 'var(--primary)' : 'var(--text-muted)', borderRadius: '8px', fontWeight: 600, fontSize: '0.85rem', cursor: 'pointer', marginLeft: 'auto' }}>⚙️ ตั้งค่าระบบ</button>
        )}
      </div>

      {/* Main Tab Rendering */}
      {loading && <div style={{ textAlign: 'center', padding: '40px 0', fontSize: '1rem', color: 'var(--text-muted)' }}>⏳ กำลังอัปเดตระบบข้อมูล...</div>}

      {!loading && activeTab === 'form' && (
        <div className="glass-panel animate-fade-in" style={{ maxWidth: '750px', margin: '0 auto' }}>
          <h3 style={{ fontSize: '1.2rem', fontWeight: 700, marginBottom: '16px', borderBottom: '1px solid var(--border-color)', paddingBottom: '8px' }}>📝 เขียนใบขออนุญาตลาออนไลน์</h3>
          
          <form onSubmit={handleSubmitLeave} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            
            <div className="form-grid">
              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '6px' }}>👤 ชื่อ - นามสกุล ผู้ขอลา</label>
                <select 
                  value={selectedEmployeeId} 
                  onChange={(e) => setSelectedEmployeeId(e.target.value)}
                  style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)', cursor: 'pointer' }}
                >
                  <option value="" style={{ background: '#1e293b', color: '#f8fafc' }}>-- ค้นหา / เลือกรายชื่อพนักงาน --</option>
                  {employeesData.map(emp => (
                    <option key={emp.id} value={String(emp.id)} style={{ background: '#1e293b', color: '#f8fafc' }}>
                      {emp.name} ({emp.position})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '6px' }}>📝 ประเภทการขอลา</label>
                <select 
                  value={leaveType} 
                  onChange={(e) => setLeaveType(e.target.value)}
                  style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)' }}
                >
                  <option value="ลาป่วย">ลาป่วย</option>
                  <option value="ลากิจ">ลากิจ</option>
                  <option value="ลาคลอด">ลาคลอด</option>
                  <option value="ลาพักผ่อน">ลาพักผ่อน (ลาพักร้อน)</option>
                  <option value="ลาอุปสมบท">ลาอุปสมบท</option>
                </select>
              </div>
            </div>

            {/* Display Balance Stats for selected Employee */}
            {selectedEmployeeId && currentBalance && (
              <div style={{
                background: 'rgba(159,122,234,0.06)',
                border: '1px solid rgba(159,122,234,0.2)',
                borderRadius: '10px',
                padding: '12px 16px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center'
              }}>
                <span style={{ fontSize: '0.88rem', fontWeight: 600 }}>📊 โควตาสิทธิ์คงเหลือของประเภท [{leaveType}] :</span>
                <span style={{ fontSize: '1.2rem', fontWeight: 800, color: 'var(--primary)' }}>
                  {currentBalance[getBalanceField(leaveType)]} วันทำการ
                </span>
              </div>
            )}

            {/* 1. สำหรับลาป่วย ลากิจ ลาคลอด: ข้อมูลการลาครั้งสุดท้าย */}
            {['ลาป่วย', 'ลากิจ', 'ลาคลอด'].includes(leaveType) && selectedEmployeeId && (
              <div style={{
                background: 'rgba(255,255,255,0.03)',
                border: '1px solid var(--border-color)',
                borderRadius: '12px',
                padding: '16px',
                marginTop: '4px'
              }}>
                <h4 style={{ fontSize: '0.9rem', fontWeight: 700, color: 'var(--primary)', margin: '0 0 12px 0' }}>📋 ข้อมูลสถิติการลาครั้งสุดท้าย</h4>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: '12px' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '4px' }}>ประเภทการลาครั้งสุดท้าย</label>
                    <select
                      value={lastLeaveType}
                      onChange={e => setLastLeaveType(e.target.value)}
                      style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.82rem' }}
                    >
                      <option value="">-- ไม่มีประวัติการลา --</option>
                      <option value="ป่วย">ป่วย</option>
                      <option value="กิจส่วนตัว">กิจส่วนตัว</option>
                      <option value="คลอดบุตร">คลอดบุตร</option>
                    </select>
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '4px' }}>ตั้งแต่วันที่</label>
                    <input
                      type="date"
                      value={lastLeaveStartDate}
                      onChange={e => setLastLeaveStartDate(e.target.value)}
                      style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.82rem' }}
                    />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '4px' }}>ถึงวันที่</label>
                    <input
                      type="date"
                      value={lastLeaveEndDate}
                      onChange={e => setLastLeaveEndDate(e.target.value)}
                      style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.82rem' }}
                    />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '4px' }}>จำนวนวันลาครั้งสุดท้าย</label>
                    <input
                      type="number"
                      step="0.5"
                      value={lastLeaveDays}
                      onChange={e => setLastLeaveDays(e.target.value)}
                      placeholder="จำนวนวัน"
                      style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.82rem' }}
                    />
                  </div>
                </div>
              </div>
            )}

            {/* 2. สำหรับลาพักผ่อน: ประวัติสิทธิ์วันลาพักผ่อน */}
            {leaveType === 'ลาพักผ่อน' && selectedEmployeeId && (
              <div style={{
                background: 'rgba(255,255,255,0.03)',
                border: '1px solid var(--border-color)',
                borderRadius: '12px',
                padding: '16px',
                marginTop: '4px'
              }}>
                <h4 style={{ fontSize: '0.9rem', fontWeight: 700, color: 'var(--cyan)', margin: '0 0 12px 0' }}>🌴 ประวัติสิทธิ์วันลาพักผ่อน</h4>
                
                {/* Quick preset buttons for Civil Servant and Govt Employee */}
                <div style={{ display: 'flex', gap: '8px', marginBottom: '14px', flexWrap: 'wrap', alignItems: 'center' }}>
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: 600 }}>⚡ โควตาด่วน:</span>
                  <button
                    type="button"
                    onClick={() => {
                      setVacationAccumulated(20);
                      setVacationQuotaCurrentYear(10);
                      setVacationQuotaTotal(30);
                      setVacationRemaining(30 - parseFloat(vacationTaken || 0) - calculatedDaysCount);
                    }}
                    style={{
                      padding: '6px 12px',
                      background: 'rgba(139, 92, 246, 0.08)',
                      border: '1px solid rgba(139, 92, 246, 0.25)',
                      color: 'var(--primary)',
                      borderRadius: '8px',
                      fontSize: '0.75rem',
                      fontWeight: 700,
                      cursor: 'pointer',
                      transition: 'all 0.2s'
                    }}
                    onMouseEnter={e => e.target.style.background = 'rgba(139, 92, 246, 0.15)'}
                    onMouseLeave={e => e.target.style.background = 'rgba(139, 92, 246, 0.08)'}
                  >
                    🎖️ ข้าราชการ (สะสมปี 68: 20 วัน + สิทธิ์ปี 69: 10 วัน)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setVacationAccumulated(5);
                      setVacationQuotaCurrentYear(10);
                      setVacationQuotaTotal(15);
                      setVacationRemaining(15 - parseFloat(vacationTaken || 0) - calculatedDaysCount);
                    }}
                    style={{
                      padding: '6px 12px',
                      background: 'rgba(6, 182, 212, 0.08)',
                      border: '1px solid rgba(6, 182, 212, 0.25)',
                      color: 'var(--cyan)',
                      borderRadius: '8px',
                      fontSize: '0.75rem',
                      fontWeight: 700,
                      cursor: 'pointer',
                      transition: 'all 0.2s'
                    }}
                    onMouseEnter={e => e.target.style.background = 'rgba(6, 182, 212, 0.15)'}
                    onMouseLeave={e => e.target.style.background = 'rgba(6, 182, 212, 0.08)'}
                  >
                    💼 พนักงานราชการ (สะสมปี 68: 5 วัน + สิทธิ์ปี 69: 10 วัน)
                  </button>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: '12px' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '4px' }}>วันลาพักผ่อนสะสมปี 68</label>
                    <input
                      type="number"
                      value={vacationAccumulated}
                      onChange={e => {
                        const val = parseFloat(e.target.value) || 0;
                        setVacationAccumulated(val);
                        setVacationQuotaTotal(val + parseFloat(vacationQuotaCurrentYear || 0));
                        setVacationRemaining(val + parseFloat(vacationQuotaCurrentYear || 0) - parseFloat(vacationTaken || 0) - calculatedDaysCount);
                      }}
                      style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.82rem' }}
                    />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '4px' }}>สิทธิ์วันลาพักผ่อนปี 69</label>
                    <input
                      type="number"
                      value={vacationQuotaCurrentYear}
                      onChange={e => {
                        const val = parseFloat(e.target.value) || 0;
                        setVacationQuotaCurrentYear(val);
                        setVacationQuotaTotal(parseFloat(vacationAccumulated || 0) + val);
                        setVacationRemaining(parseFloat(vacationAccumulated || 0) + val - parseFloat(vacationTaken || 0) - calculatedDaysCount);
                      }}
                      style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.82rem' }}
                    />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '4px' }}>รวมวันลาพักผ่อนทั้งหมด</label>
                    <div style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'rgba(0,0,0,0.15)', color: 'var(--text-main)', fontSize: '0.82rem', fontWeight: 'bold', textAlign: 'center' }}>
                      {parseFloat(vacationAccumulated || 0) + parseFloat(vacationQuotaCurrentYear || 0)}
                    </div>
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '4px' }}>ลาพักผ่อนมาแล้ว</label>
                    <input
                      type="number"
                      value={vacationTaken}
                      onChange={e => {
                        const val = parseFloat(e.target.value) || 0;
                        setVacationTaken(val);
                        const tot = parseFloat(vacationAccumulated || 0) + parseFloat(vacationQuotaCurrentYear || 0);
                        setVacationRemaining(tot - val - calculatedDaysCount);
                      }}
                      style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.82rem' }}
                    />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '4px' }}>สิทธิ์วันลาพักผ่อนคงเหลือปี 69</label>
                    <div style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'rgba(0,0,0,0.15)', color: 'var(--green)', fontSize: '0.82rem', fontWeight: 'bold', textAlign: 'center' }}>
                      {(parseFloat(vacationAccumulated || 0) + parseFloat(vacationQuotaCurrentYear || 0)) - parseFloat(vacationTaken || 0) - calculatedDaysCount}
                    </div>
                  </div>
                </div>
              </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '16px', alignItems: 'center' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '6px' }}>📅 เริ่มต้นลาวันที่</label>
                <input 
                  type="date" 
                  value={startDate} 
                  onChange={(e) => setStartDate(e.target.value)}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '6px' }}>📅 ลาถึงวันที่ (สิ้นสุด)</label>
                <input 
                  type="date" 
                  value={endDate} 
                  onChange={(e) => setEndDate(e.target.value)}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '6px' }}>⏱️ จำนวนวันลาสุทธิ</label>
                <div style={{ padding: '9px 12px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'rgba(0,0,0,0.15)', color: 'var(--cyan)', fontWeight: 'bold', fontSize: '0.95rem', textAlign: 'center' }}>
                  {calculatedDaysCount} วันทำการ
                </div>
              </div>
            </div>

            {startDate && endDate && startDate === endDate && calculatedDaysCount > 0 && (
              <div style={{
                display: 'flex',
                alignItems: 'center',
                gap: '12px',
                background: 'rgba(255,255,255,0.02)',
                border: '1px solid var(--border-color)',
                borderRadius: '12px',
                padding: '12px 16px',
                marginTop: '-4px'
              }}>
                <span style={{ fontSize: '0.85rem', fontWeight: 600 }}>🕒 ระบุช่วงเวลาที่ต้องการลา:</span>
                <div style={{ display: 'flex', gap: '8px' }}>
                  {[
                    { val: 'full', label: '☀️ เต็มวัน (1.0 วัน)' },
                    { val: 'morning', label: '🌅 ครึ่งวันเช้า (0.5 วัน)' },
                    { val: 'afternoon', label: '🌇 ครึ่งวันบ่าย (0.5 วัน)' }
                  ].map(slot => (
                    <button
                      key={slot.val}
                      type="button"
                      onClick={() => setLeaveTimeSlot(slot.val)}
                      style={{
                        padding: '6px 12px',
                        borderRadius: '8px',
                        border: 'none',
                        background: leaveTimeSlot === slot.val ? 'var(--primary)' : 'rgba(255,255,255,0.05)',
                        color: '#fff',
                        fontSize: '0.8rem',
                        fontWeight: 600,
                        cursor: 'pointer',
                        transition: 'background 0.15s, transform 0.1s'
                      }}
                      onMouseDown={e => e.currentTarget.style.transform = 'scale(0.95)'}
                      onMouseUp={e => e.currentTarget.style.transform = 'scale(1)'}
                    >
                      {slot.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {holidaysInRange.length > 0 && (
              <div style={{
                background: 'rgba(239,68,68,0.05)',
                border: '1px solid rgba(239,68,68,0.15)',
                borderRadius: '10px',
                padding: '10px 14px',
                marginTop: '-4px'
              }}>
                <span style={{ fontSize: '0.80rem', fontWeight: 700, color: 'var(--red)', display: 'block', marginBottom: '6px' }}>
                  📢 พบวันหยุดราชการในช่วงเวลาที่เลือก (หักออกจากการคำนวณวันลาเรียบร้อยแล้ว):
                </span>
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                  {holidaysInRange.map(h => (
                    <span key={h.date} style={{ fontSize: '0.72rem', background: 'rgba(239,68,68,0.10)', border: '1px solid rgba(239,68,68,0.22)', color: 'var(--red)', padding: '2px 8px', borderRadius: '6px', fontWeight: 600 }}>
                      🎉 {h.name} ({new Date(h.date).toLocaleDateString('th-TH', {day:'numeric', month:'short'})})
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div>
              <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '6px' }}>📌 เหตุผลการลา</label>
              <textarea 
                rows="3" 
                value={reason} 
                onChange={(e) => setReason(e.target.value)}
                placeholder="ระบุวัตถุประสงค์ความประสงค์และรายละเอียด..."
                style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)' }}
              />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: '16px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '6px' }}>📞 เบอร์โทรศัพท์ติดต่อ</label>
                <input 
                  type="tel" 
                  value={phone} 
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="08X-XXXXXXX"
                  style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '6px' }}>🏠 ที่อยู่ระหว่างการลา</label>
                <input 
                  type="text" 
                  value={address} 
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="ระบุสถานที่พำนักที่จะสามารถติดต่อได้..."
                  style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)' }}
                />
              </div>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '6px' }}>📧 อีเมลส่วนตัวสำหรับรับใบลาที่อนุมัติแล้ว (PDF)</label>
              <input 
                type="email" 
                value={applicantEmail} 
                onChange={(e) => setApplicantEmail(e.target.value)}
                placeholder="อีเมลส่วนตัวของคุณ เช่น somchai.j@gmail.com"
                style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)' }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '8px' }}>📁 แนบเอกสารเพิ่มเติม (เช่น ใบรับรองแพทย์ / ไฟล์ภาพ)</label>
              {/* Drop Zone */}
              <div
                onDragOver={(e) => { e.preventDefault(); setAttachmentDragOver(true); }}
                onDragLeave={() => setAttachmentDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setAttachmentDragOver(false);
                  const file = e.dataTransfer.files[0];
                  if (!file) return;
                  setAttachmentFile(file);
                  setAttachmentName(file.name);
                  const reader = new FileReader();
                  reader.onload = (ev) => setAttachmentPreview(ev.target.result);
                  reader.readAsDataURL(file);
                }}
                onClick={() => document.getElementById('attachment-file-input').click()}
                style={{
                  border: `2px dashed ${attachmentDragOver ? 'var(--primary)' : 'var(--border-color)'}`,
                  borderRadius: '12px',
                  padding: '20px',
                  textAlign: 'center',
                  cursor: 'pointer',
                  background: attachmentDragOver ? 'rgba(159,122,234,0.08)' : 'var(--bg-dark)',
                  transition: 'all 0.2s',
                  position: 'relative'
                }}
              >
                <input
                  id="attachment-file-input"
                  type="file"
                  accept="image/*,application/pdf"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const file = e.target.files[0];
                    if (!file) return;
                    setAttachmentFile(file);
                    setAttachmentName(file.name);
                    const reader = new FileReader();
                    reader.onload = (ev) => setAttachmentPreview(ev.target.result);
                    reader.readAsDataURL(file);
                  }}
                />
                {attachmentPreview ? (
                  <div style={{ position: 'relative', display: 'inline-block' }}>
                    {attachmentPreview.startsWith('data:image') ? (
                      <img
                        src={attachmentPreview}
                        alt="ตัวอย่างเอกสาร"
                        style={{ maxWidth: '100%', maxHeight: '180px', borderRadius: '8px', objectFit: 'contain', display: 'block', margin: '0 auto' }}
                      />
                    ) : (
                      <div style={{ fontSize: '3rem', marginBottom: '6px' }}>📄</div>
                    )}
                    <div style={{ marginTop: '8px', fontSize: '0.8rem', color: 'var(--text-muted)', wordBreak: 'break-all' }}>{attachmentName}</div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setAttachmentFile(null);
                        setAttachmentPreview(null);
                        setAttachmentName('');
                      }}
                      style={{
                        marginTop: '10px',
                        padding: '4px 14px',
                        background: 'rgba(239,68,68,0.1)',
                        border: '1px solid rgba(239,68,68,0.3)',
                        color: 'var(--red)',
                        borderRadius: '8px',
                        cursor: 'pointer',
                        fontSize: '0.78rem',
                        fontWeight: 600
                      }}
                    >
                      ✕ ลบไฟล์
                    </button>
                  </div>
                ) : (
                  <div>
                    <div style={{ fontSize: '2.5rem', marginBottom: '8px' }}>📎</div>
                    <div style={{ fontSize: '0.88rem', color: 'var(--text-main)', fontWeight: 600 }}>คลิกหรือลากไฟล์มาวางที่นี่</div>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '4px' }}>รองรับ: รูปภาพ (JPG, PNG, HEIC) และ PDF</div>
                  </div>
                )}
              </div>
            </div>

            {formError && <div style={{ color: 'var(--red)', fontSize: '0.85rem', fontWeight: 500 }}>{formError}</div>}
            {formSuccess && <div style={{ color: 'var(--green)', fontSize: '0.85rem', fontWeight: 500 }}>{formSuccess}</div>}

            <div style={{ display: 'flex', gap: '10px', marginTop: '10px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={handlePreviewForm}
                style={{
                  flex: '1 1 200px',
                  display: 'flex',
                  justifyContent: 'center',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '12px',
                  background: 'rgba(6,182,212,0.1)',
                  border: '1px solid rgba(6,182,212,0.3)',
                  color: 'var(--cyan)',
                  borderRadius: '12px',
                  fontWeight: 'bold',
                  fontSize: '0.88rem',
                  cursor: 'pointer',
                  transition: 'all 0.2s'
                }}
              >
                👁️ ดูตัวอย่างใบลา (พรีวิว)
              </button>
              <button type="submit" className="glow-button" style={{ flex: '1 1 200px', justifyContent: 'center' }}>
                🚀 ส่งใบขออนุมัติลาออนไลน์
              </button>
            </div>
          </form>
        </div>
      )}

      {/* History and Status Tab */}
      {!loading && activeTab === 'history' && (() => {
        const isDirector = role === 'director' || currentUser?.role === 'director';
        const isAdmin = !isDirector && (role === 'admin' || (currentUser?.role === 'admin' && role !== 'requester'));
        const isRequester = !isDirector && !isAdmin;
        const selectedEmployeeForUser = employeesData.find(emp => String(emp.id) === String(selectedEmployeeId))
          || employeesData.find(emp => cleanPersonName(emp.name) === cleanPersonName(currentUser?.displayName));
        const ownerIds = new Set(
          [currentUser?.employeeId, selectedEmployeeId, selectedEmployeeForUser?.id, selectedEmployeeForUser?.employee_id, selectedEmployeeForUser?.employeeId]
            .filter(v => v !== undefined && v !== null && v !== '')
            .map(v => String(v))
        );
        const ownerName = cleanPersonName(selectedEmployeeForUser?.name || currentUser?.displayName);

        const filteredRequests = requests.filter(req => {
          // If the viewer is a normal user (not admin/director), they should only see their own requests
          if (isRequester) {
            const matchesOwnId = req.employee_id != null && ownerIds.has(String(req.employee_id));
            const matchesOwnName = ownerName && cleanPersonName(req.employee_name) === ownerName;
            if (!matchesOwnId && !matchesOwnName) return false;
          }

          // Director view strictly shows pending requests needing approval
          if (isDirector) {
            if (req.status !== 'pending') return false;
          } else {
            if (historyFilterStatus !== 'all' && req.status !== historyFilterStatus) return false;
          }

          if (historySearchName && !req.employee_name?.toLowerCase().includes(historySearchName.toLowerCase())) return false;
          if (historyFilterType !== 'all') {
            const formatted = formatLeaveType(req.leave_type);
            const matchesType = req.leave_type === historyFilterType
              || req.leave_type?.startsWith(historyFilterType)
              || formatted === historyFilterType
              || formatted?.startsWith(historyFilterType);
            if (!matchesType) return false;
          }
          if (historyFilterDateFrom && req.start_date < historyFilterDateFrom) return false;
          if (historyFilterDateTo && req.end_date > historyFilterDateTo) return false;
          return true;
        });

        const getStatusInfo = (status) => {
          if (status === 'approved') return { color: 'var(--green)', bg: 'rgba(16,185,129,0.1)', border: 'rgba(16,185,129,0.3)', text: '✅ อนุมัติแล้ว' };
          if (status === 'rejected') return { color: 'var(--red)', bg: 'rgba(239,68,68,0.1)', border: 'rgba(239,68,68,0.3)', text: '❌ ไม่อนุมัติ' };
          if (status === 'cancelled') return { color: 'var(--text-muted)', bg: 'rgba(255,255,255,0.05)', border: 'rgba(255,255,255,0.1)', text: '🚫 ยกเลิกคำขอ' };
          return { color: 'var(--yellow)', bg: 'rgba(245,158,11,0.1)', border: 'rgba(245,158,11,0.3)', text: '⏳ รออนุมัติ' };
        };

        const getTypeColor = (type) => {
          if (!type) return 'var(--primary)';
          if (type.startsWith('ลาป่วย') || type === 'sick') return 'var(--red)';
          if (type.startsWith('ลากิจ') || type === 'personal') return 'var(--yellow)';
          if (type.startsWith('ลาคลอด') || type === 'maternity') return 'var(--secondary)';
          if (type.startsWith('ลาพักผ่อน') || type === 'vacation') return 'var(--cyan)';
          return 'var(--primary)';
        };

        return (
          <div className="animate-fade-in" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            {focusNotice && (
              <div role="status" style={{ padding: '10px 14px', borderRadius: '10px', background: 'rgba(245,158,11,0.10)', border: '1px solid rgba(245,158,11,0.35)', fontWeight: 600, fontSize: '0.88rem' }}>
                {focusNotice}
              </div>
            )}
            {/* Header Bar */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
              <h3 style={{ fontSize: '1.2rem', fontWeight: 700, margin: 0 }}>
                {isDirector ? '⏳ ใบขออนุญาตลาที่รอพิจารณา' : '📋 ประวัติใบลาและสถานะล่าสุด'}
                <span style={{ fontSize: '0.78rem', fontWeight: 500, color: 'var(--text-muted)', marginLeft: '10px' }}>
                  ({filteredRequests.length} รายการ)
                </span>
              </h3>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <button
                  onClick={() => {
                    loadDatabaseSilently();
                    showToast('success', '🔄 อัปเดตข้อมูลล่าสุดเรียบร้อยแล้ว');
                  }}
                  style={{
                    padding: '6px 12px',
                    background: 'rgba(159,122,234,0.1)',
                    border: '1px solid rgba(159,122,234,0.3)',
                    color: 'var(--primary)',
                    borderRadius: '8px',
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                  title="กดเพื่อดึงข้อมูลใบลาล่าสุดทันที"
                >
                  🔄 รีเฟรช
                </button>
                <div style={{ display: 'flex', background: 'rgba(0,0,0,0.15)', borderRadius: '8px', padding: '3px', gap: '2px' }}>
                  <button onClick={() => setHistoryViewMode('cards')} style={{ padding: '5px 10px', borderRadius: '6px', border: 'none', background: historyViewMode === 'cards' ? 'var(--primary)' : 'transparent', color: '#fff', fontSize: '0.75rem', fontWeight: 600, cursor: 'pointer' }}>🃏 Card</button>
                  <button onClick={() => setHistoryViewMode('table')} style={{ padding: '5px 10px', borderRadius: '6px', border: 'none', background: historyViewMode === 'table' ? 'var(--primary)' : 'transparent', color: '#fff', fontSize: '0.75rem', fontWeight: 600, cursor: 'pointer' }}>📊 Table</button>
                </div>
                <button onClick={() => exportToCSV(filteredRequests)} style={{ padding: '7px 14px', background: 'rgba(16,185,129,0.08)', border: '1px solid rgba(16,185,129,0.3)', color: 'var(--green)', borderRadius: '8px', fontSize: '0.78rem', fontWeight: 700, cursor: 'pointer' }}>
                  ⬇️ Export CSV
                </button>
              </div>
            </div>

            {/* Filter Panel */}
            <div className="glass-panel" style={{ padding: '14px 18px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '10px', alignItems: 'end' }}>
                {!isRequester && (
                  <div>
                    <label style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '4px', fontWeight: 600 }}>🔍 ค้นหาชื่อ</label>
                    <input type="text" value={historySearchName} onChange={e => setHistorySearchName(e.target.value)} placeholder="พิมพ์ชื่อ..." style={{ width: '100%', padding: '7px 10px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.82rem' }} />
                  </div>
                )}
                <div>
                  <label style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '4px', fontWeight: 600 }}>📋 ประเภทการลา</label>
                  <select value={historyFilterType} onChange={e => setHistoryFilterType(e.target.value)} style={{ width: '100%', padding: '7px 10px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.82rem' }}>
                    <option value="all">ทุกประเภท</option>
                    <option value="ลาป่วย">ลาป่วย</option>
                    <option value="ลากิจ">ลากิจ</option>
                    <option value="ลาคลอด">ลาคลอด</option>
                    <option value="ลาพักผ่อน">ลาพักผ่อน</option>
                    <option value="ลาอุปสมบท">ลาอุปสมบท</option>
                  </select>
                </div>
                {!isDirector && (
                  <div>
                    <label style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '4px', fontWeight: 600 }}>🔖 สถานะ</label>
                    <select value={historyFilterStatus} onChange={e => setHistoryFilterStatus(e.target.value)} style={{ width: '100%', padding: '7px 10px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.82rem' }}>
                      <option value="all">ทุกสถานะ</option>
                      <option value="pending">รออนุมัติ</option>
                      <option value="approved">อนุมัติแล้ว</option>
                      <option value="rejected">ไม่อนุมัติ</option>
                      <option value="cancelled">ยกเลิกคำขอ</option>
                    </select>
                  </div>
                )}
                <div>
                  <label style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '4px', fontWeight: 600 }}>📅 จากวันที่</label>
                  <input type="date" value={historyFilterDateFrom} onChange={e => setHistoryFilterDateFrom(e.target.value)} style={{ width: '100%', padding: '7px 10px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.82rem' }} />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '4px', fontWeight: 600 }}>📅 ถึงวันที่</label>
                  <input type="date" value={historyFilterDateTo} onChange={e => setHistoryFilterDateTo(e.target.value)} style={{ width: '100%', padding: '7px 10px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.82rem' }} />
                </div>
                <div style={{ display: 'flex', alignItems: 'flex-end' }}>
                  <button onClick={() => { setHistorySearchName(''); setHistoryFilterType('all'); setHistoryFilterStatus('all'); setHistoryFilterDateFrom(''); setHistoryFilterDateTo(''); }} style={{ width: '100%', padding: '7px 12px', background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.25)', color: 'var(--red)', borderRadius: '8px', fontSize: '0.78rem', fontWeight: 600, cursor: 'pointer' }}>
                    🗑️ ล้าง Filter
                  </button>
                </div>
              </div>
            </div>

            {/* Empty State */}
            {filteredRequests.length === 0 && (
              <div className="glass-panel" style={{ textAlign: 'center', padding: '48px 24px' }}>
                <div style={{ fontSize: '3rem', marginBottom: '12px' }}>📭</div>
                <div style={{ fontSize: '1rem', fontWeight: 700, marginBottom: '6px' }}>ไม่พบรายการที่ตรงกับเงื่อนไข</div>
                <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>ลองปรับตัวกรองหรือล้าง Filter แล้วลองใหม่</div>
              </div>
            )}

            {/* CARD VIEW */}
            {filteredRequests.length > 0 && historyViewMode === 'cards' && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(310px, 1fr))', gap: '14px' }}>
                {filteredRequests.map((req, idx) => {
                  const si = getStatusInfo(req.status);
                  const typeColor = getTypeColor(req.leave_type);
                  return (
                    <div
                      key={req.id || req.created_at + idx}
                      data-request-id={req.id}
                      className="glass-panel"
                      style={{ padding: '16px', borderLeft: `3px solid ${typeColor}`, transition: 'transform 0.18s, box-shadow 0.18s', ...(highlightRequestId && String(req.id) === highlightRequestId ? { outline: '3px solid var(--yellow, #f59e0b)', outlineOffset: '2px' } : {}) }}
                      onMouseEnter={e => { e.currentTarget.style.transform = 'translateY(-3px)'; e.currentTarget.style.boxShadow = '0 10px 28px rgba(0,0,0,0.25)'; }}
                      onMouseLeave={e => { e.currentTarget.style.transform = ''; e.currentTarget.style.boxShadow = ''; }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '10px' }}>
                        <div>
                          <div style={{ fontWeight: 800, fontSize: '0.95rem', marginBottom: '2px' }}>{req.employee_name}</div>
                          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>ยื่นเมื่อ {formatDateThai(req.created_at)}</div>
                        </div>
                        <span style={{ color: si.color, background: si.bg, border: `1px solid ${si.border}`, padding: '4px 10px', borderRadius: '20px', fontSize: '0.70rem', fontWeight: 700, whiteSpace: 'nowrap' }}>
                          {si.text}
                        </span>
                      </div>

                      <div style={{ marginBottom: '10px' }}>
                        <span style={{ color: typeColor, background: `${typeColor}18`, border: `1px solid ${typeColor}40`, padding: '3px 10px', borderRadius: '6px', fontSize: '0.8rem', fontWeight: 700 }}>
                          {formatLeaveType(req.leave_type)}
                        </span>
                      </div>

                      <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '8px', fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                        <span>📅 {formatDateThai(req.start_date)}</span>
                        <span>→</span>
                        <span>{formatDateThai(req.end_date)}</span>
                        <span style={{ marginLeft: 'auto', fontWeight: 800, fontSize: '0.9rem', color: typeColor }}>{req.days} วัน</span>
                      </div>

                      {cleanLeaveReason(req.reason) && (
                        <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', fontStyle: 'italic', marginBottom: '10px', padding: '6px 8px', background: 'rgba(255,255,255,0.02)', borderRadius: '6px', borderLeft: '2px solid var(--border-color)' }}>
                          "{cleanLeaveReason(req.reason)}"
                        </div>
                      )}

                      {req.director_comment && (
                        <div style={{ fontSize: '0.75rem', color: 'var(--primary)', fontStyle: 'italic', marginBottom: '10px' }}>
                          💬 ผอ.: {req.director_comment}
                        </div>
                      )}

                      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', borderTop: '1px solid var(--border-color)', paddingTop: '10px', marginTop: '4px' }}>
                        {(isDirector || isAdmin) && req.status === 'pending' && (
                          <>
                            <input type="text" placeholder="ความเห็น ผอ. (ถ้ามี)..." value={directorComments[req.id] || ''} onChange={e => setDirectorComments(prev => ({ ...prev, [req.id]: e.target.value }))} style={{ flex: '1 1 100%', padding: '5px 8px', borderRadius: '6px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.75rem' }} />
                            <button onClick={() => setSignTarget({ requestId: req.id, status: 'approved' })} style={{ flex: 1, padding: '5px 10px', background: 'var(--green)', border: 'none', color: '#fff', borderRadius: '6px', fontWeight: 'bold', fontSize: '0.75rem', cursor: 'pointer' }}>✅ อนุมัติ</button>
                            <button onClick={() => setSignTarget({ requestId: req.id, status: 'rejected' })} style={{ flex: 1, padding: '5px 10px', background: 'var(--red)', border: 'none', color: '#fff', borderRadius: '6px', fontWeight: 'bold', fontSize: '0.75rem', cursor: 'pointer' }}>❌ ปฏิเสธ</button>
                          </>
                        )}
                        <button onClick={() => setActivePrintRequest(req)} style={{ padding: '5px 12px', background: 'rgba(6,182,212,0.08)', border: '1px solid rgba(6,182,212,0.25)', color: 'var(--cyan)', borderRadius: '6px', fontWeight: 'bold', fontSize: '0.75rem', cursor: 'pointer' }} title="ดูตัวอย่างใบลาก่อนสั่งพิมพ์">👁️ พรีวิวใบลา</button>
                        {(req.status === 'pending' || req.status === 'approved') && (
                          <button onClick={() => handleCancelRequest(req.id)} style={{ padding: '5px 12px', background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.25)', color: 'var(--red)', borderRadius: '6px', fontWeight: 'bold', fontSize: '0.75rem', cursor: 'pointer' }}>🚫 ยกเลิกใบลา</button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* TABLE VIEW */}
            {filteredRequests.length > 0 && historyViewMode === 'table' && (
              <div className="glass-panel" style={{ overflowX: 'auto', padding: 0 }}>
                <table className="responsive-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem', textAlign: 'left' }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--border-color)', background: 'rgba(255,255,255,0.03)' }}>
                      <th style={{ padding: '12px 10px', fontWeight: 700 }}>วันที่ยื่น</th>
                      <th style={{ padding: '12px 10px', fontWeight: 700 }}>ชื่อ - สกุล</th>
                      <th style={{ padding: '12px 10px', fontWeight: 700 }}>ประเภท</th>
                      <th style={{ padding: '12px 10px', fontWeight: 700 }}>วันที่ขอลา</th>
                      <th style={{ padding: '12px 10px', fontWeight: 700 }}>จำนวน</th>
                      <th style={{ padding: '12px 10px', fontWeight: 700 }}>เหตุผล</th>
                      <th style={{ padding: '12px 10px', fontWeight: 700 }}>สถานะ</th>
                      <th style={{ padding: '12px 10px', fontWeight: 700 }}>จัดการ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRequests.map((req, idx) => {
                      const si = getStatusInfo(req.status);
                      const typeColor = getTypeColor(req.leave_type);
                      return (
                        <tr key={req.id || req.created_at + idx} data-request-id={req.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.02)', verticalAlign: 'middle', ...(highlightRequestId && String(req.id) === highlightRequestId ? { background: 'rgba(245,158,11,0.15)', outline: '2px solid var(--yellow, #f59e0b)' } : {}) }}>
                          <td data-label="วันที่ยื่น" style={{ padding: '10px', color: 'var(--text-muted)' }}>{formatDateThai(req.created_at)}</td>
                          <td data-label="ชื่อ - สกุล" style={{ padding: '10px', fontWeight: 600 }}>{req.employee_name}</td>
                          <td data-label="ประเภท" style={{ padding: '10px' }}><span style={{ color: typeColor, fontWeight: 700 }}>{formatLeaveType(req.leave_type)}</span></td>
                          <td data-label="วันที่ขอลา" style={{ padding: '10px', whiteSpace: 'nowrap' }}>{formatDateThai(req.start_date)} – {formatDateThai(req.end_date)}</td>
                          <td data-label="จำนวน" style={{ padding: '10px', fontWeight: 'bold', color: typeColor }}>{req.days} วัน</td>
                          <td data-label="เหตุผล" style={{ padding: '10px', color: 'var(--text-muted)', maxWidth: '120px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{cleanLeaveReason(req.reason) || '-'}</td>
                          <td data-label="สถานะ" style={{ padding: '10px' }}>
                            <span style={{ color: si.color, background: si.bg, border: `1px solid ${si.border}`, padding: '3px 8px', borderRadius: '6px', fontSize: '0.70rem', fontWeight: 700 }}>{si.text}</span>
                          </td>
                          <td data-label="จัดการ" style={{ padding: '10px' }}>
                            <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                              {(isDirector || isAdmin) && req.status === 'pending' && (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: '150px' }}>
                                  <input type="text" placeholder="ความเห็น..." value={directorComments[req.id] || ''} onChange={e => setDirectorComments(prev => ({ ...prev, [req.id]: e.target.value }))} style={{ padding: '4px 7px', borderRadius: '5px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.72rem' }} />
                                  <div style={{ display: 'flex', gap: '4px' }}>
                                    <button onClick={() => setSignTarget({ requestId: req.id, status: 'approved' })} style={{ flex: 1, padding: '4px', background: 'var(--green)', border: 'none', color: '#fff', borderRadius: '5px', fontWeight: 'bold', fontSize: '0.70rem', cursor: 'pointer' }}>✅</button>
                                    <button onClick={() => setSignTarget({ requestId: req.id, status: 'rejected' })} style={{ flex: 1, padding: '4px', background: 'var(--red)', border: 'none', color: '#fff', borderRadius: '5px', fontWeight: 'bold', fontSize: '0.70rem', cursor: 'pointer' }}>❌</button>
                                  </div>
                                </div>
                              )}
                              <button onClick={() => setActivePrintRequest(req)} style={{ padding: '5px 8px', background: 'rgba(6,182,212,0.08)', border: '1px solid rgba(6,182,212,0.25)', color: 'var(--cyan)', borderRadius: '6px', fontSize: '0.70rem', cursor: 'pointer' }} title="ดูตัวอย่างใบลาก่อนสั่งพิมพ์">👁️</button>
                              {(req.status === 'pending' || req.status === 'approved') && (
                                <button onClick={() => handleCancelRequest(req.id)} style={{ padding: '5px 8px', background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.25)', color: 'var(--red)', borderRadius: '6px', fontSize: '0.70rem', cursor: 'pointer' }} title="ยกเลิกใบลา">🚫</button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })()}




      {/* Dashboard Overview Tab */}
      {!loading && activeTab === 'dashboard' && (

        <div className="animate-fade-in" style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
          {/* Quick Info Cards */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px' }}>
            <div className="glass-panel" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>👥 วันนี้มีคนลา (คน)</span>
              <span style={{ fontSize: '1.8rem', fontWeight: 800, color: 'var(--cyan)' }}>{stats.todayLeavers.length} คน</span>
              <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                {stats.todayLeavers.length > 0 ? stats.todayLeavers.join(', ') : 'ไม่มีบุคลากรลาวันนี้'}
              </span>
            </div>
            <div className="glass-panel" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>⏳ รายการใบลาที่รออนุมัติ</span>
              <span style={{ fontSize: '1.8rem', fontWeight: 800, color: 'var(--yellow)' }}>{stats.pending} รายการ</span>
              <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>รอ ผอ. ตรวจสอบใบสมัคร</span>
            </div>
            <div className="glass-panel" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>📊 จำนวนวันลาพักผ่อนที่อนุมัติแล้ว</span>
              <span style={{ fontSize: '1.8rem', fontWeight: 800, color: 'var(--primary)' }}>{stats.breakdown['ลาพักผ่อน']} วัน</span>
              <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>จากโควตาประจำปี</span>
            </div>
            <div className="glass-panel" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>🌡️ ลาป่วยทั้งหมด</span>
              <span style={{ fontSize: '1.8rem', fontWeight: 800, color: 'var(--red)' }}>{stats.breakdown['ลาป่วย']} วัน</span>
              <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>นับสัญญารอบปีปัจจุบัน</span>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '20px', flexWrap: 'wrap' }}>
            {/* Charts Breakdown */}
            <div className="glass-panel">
              <h4 style={{ fontSize: '0.95rem', fontWeight: 700, marginBottom: '16px' }}>📊 สรุปยอดการลาในระบบแบ่งตามประเภทการลา (วันรวม)</h4>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {Object.entries(stats.breakdown).map(([type, days]) => {
                  const maxDays = 150; // Reference maximum for scale bar
                  const percent = Math.min(100, (days / maxDays) * 100);
                  let barColor = 'var(--primary)';
                  if (type === 'ลาป่วย') barColor = 'var(--red)';
                  if (type === 'ลากิจ') barColor = 'var(--yellow)';
                  if (type === 'ลาคลอด') barColor = 'var(--secondary)';
                  if (type === 'ลาพักผ่อน') barColor = 'var(--cyan)';

                  return (
                    <div key={type}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem', marginBottom: '4px' }}>
                        <span>{type}</span>
                        <span style={{ fontWeight: 'bold' }}>{days} วันทำการ</span>
                      </div>
                      <div style={{ height: '8px', background: 'rgba(255,255,255,0.05)', borderRadius: '4px', overflow: 'hidden' }}>
                        <div style={{ width: `${percent}%`, height: '100%', background: barColor, borderRadius: '4px', transition: 'width 0.5s ease' }}></div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Frequent Leavers */}
            <div className="glass-panel">
              <h4 style={{ fontSize: '0.95rem', fontWeight: 700, marginBottom: '12px' }}>🔥 บุคลากรที่ลาบ่อยสูงสุด</h4>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {stats.frequent.map((f, i) => (
                  <div key={f.name} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.82rem', padding: '6px 8px', background: 'rgba(255,255,255,0.02)', borderRadius: '6px' }}>
                    <span>{i + 1}. {f.name}</span>
                    <span style={{ fontWeight: 'bold', color: 'var(--yellow)' }}>{f.days} วัน</span>
                  </div>
                ))}
                {stats.frequent.length === 0 && (
                  <div style={{ textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.8rem', padding: '16px 0' }}>ไม่มีสถิติการลา</div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Leave Balances Tab */}
      {!loading && activeTab === 'balances' && (
        <div className="glass-panel animate-fade-in">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '10px' }}>
            <h3 style={{ fontSize: '1.2rem', fontWeight: 700, margin: 0 }}>🔒 จัดการและสิทธิ์วันลาคงเหลือของบุคลากร</h3>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button 
                onClick={() => { setShowBatchForm(!showBatchForm); setShowAddForm(false); }}
                style={{
                  padding: '8px 16px',
                  background: showBatchForm ? 'rgba(239, 68, 68, 0.08)' : 'rgba(159, 122, 234, 0.08)',
                  border: showBatchForm ? '1px solid rgba(239, 68, 68, 0.25)' : '1px solid rgba(159, 122, 234, 0.25)',
                  color: showBatchForm ? 'var(--red)' : 'var(--primary)',
                  borderRadius: '8px',
                  fontSize: '0.8rem',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                {showBatchForm ? '✖️ ปิดฟอร์มกลุ่ม' : '⚙️ ตั้งค่าโควตาทุกคน'}
              </button>
              <button 
                onClick={() => { setShowAddForm(!showAddForm); setShowBatchForm(false); }}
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
          </div>

          {/* Batch Quota Settings Form Card */}
          {showBatchForm && (
            <form onSubmit={handleBatchUpdateBalances} className="animate-fade-in" style={{
              background: 'rgba(0,0,0,0.15)',
              border: '1px solid var(--border-color)',
              borderRadius: '12px',
              padding: '16px',
              marginBottom: '20px',
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))',
              gap: '12px',
              alignItems: 'end'
            }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '4px' }}>ลาป่วยโควตา (วัน)</label>
                <input 
                  type="number" 
                  value={batchForm.sick}
                  onChange={(e) => setBatchForm({...batchForm, sick: e.target.value})}
                  style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.82rem' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '4px' }}>ลากิจโควตา (วัน)</label>
                <input 
                  type="number" 
                  value={batchForm.personal}
                  onChange={(e) => setBatchForm({...batchForm, personal: e.target.value})}
                  style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.82rem' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '4px' }}>ลาคลอดโควตา (วัน)</label>
                <input 
                  type="number" 
                  value={batchForm.maternity}
                  onChange={(e) => setBatchForm({...batchForm, maternity: e.target.value})}
                  style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.82rem' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '4px' }}>ลาพักผ่อนโควตา (วัน)</label>
                <input 
                  type="number" 
                  value={batchForm.vacation}
                  onChange={(e) => setBatchForm({...batchForm, vacation: e.target.value})}
                  style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.82rem' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '4px' }}>ลาอุปสมบทโควตา (วัน)</label>
                <input 
                  type="number" 
                  value={batchForm.ordination}
                  onChange={(e) => setBatchForm({...batchForm, ordination: e.target.value})}
                  style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.82rem' }}
                />
              </div>
              <button type="submit" className="glow-button" style={{ height: '36px', padding: '0 16px', fontSize: '0.8rem', whiteSpace: 'nowrap' }}>
                ⚙️ ตั้งค่าให้ทุกคน
              </button>
            </form>
          )}

          {/* Add Employee Form Card */}
          {showAddForm && (
            <form onSubmit={handleAddEmployee} className="animate-fade-in" style={{
              background: 'rgba(0,0,0,0.15)',
              border: '1px solid var(--border-color)',
              borderRadius: '12px',
              padding: '16px',
              marginBottom: '20px',
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
              gap: '12px',
              alignItems: 'end'
            }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '4px' }}>ชื่อ - นามสกุล</label>
                <input 
                  type="text" 
                  value={newEmpName}
                  onChange={(e) => setNewEmpName(e.target.value)}
                  placeholder="เช่น นายรักเรียน ดีเลิศ"
                  style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.82rem' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '4px' }}>ตำแหน่ง</label>
                <input 
                  type="text" 
                  value={newEmpPos}
                  onChange={(e) => setNewEmpPos(e.target.value)}
                  placeholder="เช่น ครูอัตราจ้าง"
                  style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.82rem' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '4px' }}>สถานที่ปฏิบัติงาน</label>
                <input 
                  type="text" 
                  value={newEmpLoc}
                  onChange={(e) => setNewEmpLoc(e.target.value)}
                  placeholder="เช่น ศูนย์การศึกษาพิเศษฯ"
                  style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.82rem' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '4px' }}>วันลาพักผ่อนโควตา (วัน)</label>
                <input 
                  type="number" 
                  value={newEmpVacation}
                  onChange={(e) => setNewEmpVacation(parseInt(e.target.value) || 0)}
                  style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.82rem' }}
                />
              </div>
              <button type="submit" className="glow-button" style={{ height: '36px', padding: '0 16px', fontSize: '0.8rem', whiteSpace: 'nowrap' }}>
                ➕ บันทึกพนักงาน
              </button>
            </form>
          )}

          <div style={{ overflowX: 'auto' }}>
            <table className="responsive-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem', textAlign: 'left' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border-color)', background: 'rgba(255,255,255,0.02)' }}>
                  <th style={{ padding: '10px' }}>ชื่อ - สกุล</th>
                  <th style={{ padding: '10px' }}>ตำแหน่ง</th>
                  <th style={{ padding: '10px' }}>ลาป่วยคงเหลือ</th>
                  <th style={{ padding: '10px' }}>ลากิจคงเหลือ</th>
                  <th style={{ padding: '10px' }}>ลาคลอดคงเหลือ</th>
                  <th style={{ padding: '10px' }}>ลาพักผ่อนคงเหลือ</th>
                  <th style={{ padding: '10px' }}>ลาอุปสมบทคงเหลือ</th>
                  <th style={{ padding: '10px', textAlign: 'center' }}>การจัดการ</th>
                </tr>
              </thead>
              <tbody>
                {employeesData.map(emp => {
                  const bal = balances[emp.id] || { sick: 30, personal: 45, maternity: 90, vacation: 30, ordination: 120 };
                  const isEditingThis = editingEmpId === emp.id;

                  if (isEditingThis) {
                    return (
                      <tr key={emp.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.02)', background: 'rgba(255, 255, 255, 0.04)' }}>
                        <td data-label="ชื่อ - สกุล" style={{ padding: '10px', fontWeight: 600 }}>{emp.name}</td>
                        <td data-label="ตำแหน่ง" style={{ padding: '10px', color: 'var(--text-muted)' }}>{emp.position}</td>
                        <td data-label="ลาป่วยคงเหลือ" style={{ padding: '10px' }}>
                          <input 
                            type="number" 
                            value={editForm.sick} 
                            onChange={e => setEditForm({ ...editForm, sick: e.target.value })} 
                            style={{ width: '65px', padding: '6px', border: '1px solid var(--border-color)', borderRadius: '6px', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.8rem' }}
                          />
                        </td>
                        <td data-label="ลากิจคงเหลือ" style={{ padding: '10px' }}>
                          <input 
                            type="number" 
                            value={editForm.personal} 
                            onChange={e => setEditForm({ ...editForm, personal: e.target.value })} 
                            style={{ width: '65px', padding: '6px', border: '1px solid var(--border-color)', borderRadius: '6px', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.8rem' }}
                          />
                        </td>
                        <td data-label="ลาคลอดคงเหลือ" style={{ padding: '10px' }}>
                          <input 
                            type="number" 
                            value={editForm.maternity} 
                            onChange={e => setEditForm({ ...editForm, maternity: e.target.value })} 
                            style={{ width: '65px', padding: '6px', border: '1px solid var(--border-color)', borderRadius: '6px', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.8rem' }}
                          />
                        </td>
                        <td data-label="ลาพักผ่อนคงเหลือ" style={{ padding: '10px' }}>
                          <input 
                            type="number" 
                            value={editForm.vacation} 
                            onChange={e => setEditForm({ ...editForm, vacation: e.target.value })} 
                            style={{ width: '65px', padding: '6px', border: '1px solid var(--border-color)', borderRadius: '6px', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.8rem' }}
                          />
                        </td>
                        <td data-label="ลาอุปสมบทคงเหลือ" style={{ padding: '10px' }}>
                          <input 
                            type="number" 
                            value={editForm.ordination} 
                            onChange={e => setEditForm({ ...editForm, ordination: e.target.value })} 
                            style={{ width: '65px', padding: '6px', border: '1px solid var(--border-color)', borderRadius: '6px', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.8rem' }}
                          />
                        </td>
                        <td data-label="การจัดการ" style={{ padding: '10px', textAlign: 'center' }}>
                          <div style={{ display: 'flex', gap: '6px', justifyContent: 'center' }}>
                            <button 
                              onClick={() => handleUpdateBalance(emp.id)}
                              style={{
                                padding: '6px 10px',
                                background: 'rgba(16, 185, 129, 0.1)',
                                border: '1px solid rgba(16, 185, 129, 0.25)',
                                color: 'var(--green)',
                                borderRadius: '6px',
                                cursor: 'pointer',
                                fontSize: '0.75rem',
                                fontWeight: 'bold'
                              }}
                            >
                              💾 บันทึก
                            </button>
                            <button 
                              onClick={() => setEditingEmpId(null)}
                              style={{
                                padding: '6px 10px',
                                background: 'rgba(255, 255, 255, 0.05)',
                                border: '1px solid var(--border-color)',
                                color: 'var(--text-main)',
                                borderRadius: '6px',
                                cursor: 'pointer',
                                fontSize: '0.75rem',
                                fontWeight: 'bold'
                              }}
                            >
                              ❌ ยกเลิก
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  }

                  return (
                    <tr key={emp.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.02)' }}>
                      <td data-label="ชื่อ - สกุล" style={{ padding: '10px', fontWeight: 600 }}>{emp.name}</td>
                      <td data-label="ตำแหน่ง" style={{ padding: '10px', color: 'var(--text-muted)' }}>{emp.position}</td>
                      <td data-label="ลาป่วยคงเหลือ" style={{ padding: '10px', color: 'var(--red)', fontWeight: 'bold' }}>{bal.sick} วัน</td>
                      <td data-label="ลากิจคงเหลือ" style={{ padding: '10px', color: 'var(--yellow)', fontWeight: 'bold' }}>{bal.personal} วัน</td>
                      <td data-label="ลาคลอดคงเหลือ" style={{ padding: '10px', color: 'var(--secondary)', fontWeight: 'bold' }}>{bal.maternity} วัน</td>
                      <td data-label="ลาพักผ่อนคงเหลือ" style={{ padding: '10px', color: 'var(--cyan)', fontWeight: 'bold' }}>{bal.vacation} วัน</td>
                      <td data-label="ลาอุปสมบทคงเหลือ" style={{ padding: '10px', color: 'var(--primary)', fontWeight: 'bold' }}>{bal.ordination} วัน</td>
                      <td data-label="การจัดการ" style={{ padding: '10px', textAlign: 'center' }}>
                        <div style={{ display: 'flex', gap: '6px', justifyContent: 'center' }}>
                          <button 
                            onClick={() => {
                              setEditingEmpId(emp.id);
                              setEditForm({
                                sick: bal.sick,
                                personal: bal.personal,
                                maternity: bal.maternity,
                                vacation: bal.vacation,
                                ordination: bal.ordination
                              });
                            }}
                            style={{
                              padding: '4px 8px',
                              background: 'rgba(159, 122, 234, 0.08)',
                              border: '1px solid rgba(159, 122, 234, 0.2)',
                              color: 'var(--primary)',
                              borderRadius: '6px',
                              cursor: 'pointer',
                              fontSize: '0.72rem',
                              fontWeight: 'bold'
                            }}
                          >
                            ✏️ แก้ไข
                          </button>
                          <button 
                            onClick={() => handleDeleteEmployee(emp.id, emp.name)}
                            style={{
                              padding: '4px 8px',
                              background: 'rgba(239, 68, 68, 0.08)',
                              border: '1px solid rgba(239, 68, 68, 0.2)',
                              color: 'var(--red)',
                              borderRadius: '6px',
                              cursor: 'pointer',
                              fontSize: '0.72rem',
                              fontWeight: 'bold'
                            }}
                          >
                            🗑️ ลบ
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Holidays Tab */}
      {!loading && activeTab === 'holidays' && (
        <div className="glass-panel animate-fade-in" style={{ maxWidth: '1000px', margin: '0 auto' }}>
          <HolidayCalendar role={currentUser?.role || role} holidays={holidays} setHolidays={setHolidays} />
        </div>
      )}

      {/* Settings Tab */}
      {!loading && activeTab === 'settings' && (
        <div className="glass-panel animate-fade-in" style={{ maxWidth: '650px', margin: '0 auto' }}>
          <h3 style={{ fontSize: '1.2rem', fontWeight: 700, marginBottom: '16px', borderBottom: '1px solid var(--border-color)', paddingBottom: '8px' }}>⚙️ การตั้งค่าระบบหลังบ้านและแจ้งเตือน</h3>

          <form onSubmit={handleSaveSettings} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div>
              <h4 style={{ fontSize: '0.9rem', fontWeight: 700, color: 'var(--primary)', marginBottom: '8px' }}>🤖 การแจ้งเตือนผ่าน Telegram (Telegram Notification)</h4>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', background: 'rgba(0,0,0,0.15)', padding: '14px', borderRadius: '10px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-muted)', marginBottom: '4px' }}>Telegram Bot Token</label>
                  <input 
                    type="password" 
                    value={telegramToken}
                    onChange={(e) => setTelegramToken(e.target.value)}
                    placeholder="ป้อน Bot Token (เช่น 123456789:ABCdefGhIJK...)"
                    style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.85rem' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-muted)', marginBottom: '4px' }}>Telegram Chat ID / Group ID</label>
                  <input 
                    type="text" 
                    value={telegramChatId}
                    onChange={(e) => setTelegramChatId(e.target.value)}
                    placeholder="ป้อน Chat ID (เช่น -100xxxxxxxxxx สำหรับกลุ่ม หรือ 55xxxxxx สำหรับแชทบุคคล)"
                    style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.85rem' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-muted)', marginBottom: '4px' }}>📧 ลิงก์สคริปต์ส่งอีเมลใบลาที่อนุมัติแล้ว (Google Apps Script Web App URL)</label>
                  <input
                    type="url"
                    value={emailScriptUrl}
                    onChange={(e) => setEmailScriptUrl(e.target.value)}
                    placeholder="https://script.google.com/macros/s/.../exec — วิธีตั้งค่า: docs/email-setup.md"
                    style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.85rem' }}
                  />
                </div>
              </div>
            </div>

            <div>
              <h4 style={{ fontSize: '0.9rem', fontWeight: 700, color: 'var(--cyan)', marginBottom: '8px' }}>⚡ ตั้งค่าการซิงค์ข้อมูล Supabase</h4>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', background: 'rgba(0,0,0,0.15)', padding: '14px', borderRadius: '10px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-muted)', marginBottom: '4px' }}>Supabase URL</label>
                  <input 
                    type="text" 
                    value={supabaseUrl}
                    onChange={(e) => setSupabaseUrl(e.target.value)}
                    placeholder="https://xxx.supabase.co"
                    style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.85rem' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-muted)', marginBottom: '4px' }}>Supabase Public API Key</label>
                  <input 
                    type="password" 
                    value={supabaseKey}
                    onChange={(e) => setSupabaseKey(e.target.value)}
                    placeholder="API Key / Service Role"
                    style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.85rem' }}
                  />
                </div>
              </div>
            </div>

            <button type="submit" className="glow-button" style={{ justifyContent: 'center' }}>
              💾 บันทึกการตั้งค่าทั้งหมด
            </button>
          </form>
        </div>
      )}

      {/* Signing a decision */}
      {signTarget && (() => {
        const target = requests.find(r => r.id === signTarget.requestId);
        if (!target) return null;
        return (
          <SignatureModal
            request={target}
            decision={signTarget.status}
            signerName={currentUser?.displayName}
            onCancel={() => setSignTarget(null)}
            onConfirm={handleSignedDecision}
          />
        );
      })()}

      {/* Printing Modal */}
      {activePrintRequest && (
        <PrintableLeavePdf 
          request={activePrintRequest} 
          onClose={() => { setActivePrintRequest(null); setAutoEmailRequestId(null); }} 
          autoSendEmail={autoEmailRequestId != null && autoEmailRequestId === activePrintRequest.id}
          emailScriptUrl={emailScriptUrl}
        />
      )}

    </div>
  );
};

export default LeaveOnlineSystem;
