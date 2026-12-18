import React, { useState, useEffect, useMemo } from 'react';
import { useAuth, ROLE_LABELS, ROLE_COLORS, makeUniqueUsername } from '../context/AuthContext';
import { pushSettingsToCloud } from '../utils/cloudSettings.js';
import { cleanNameForMatch, safeAlert, safeConfirm } from '../utils/leaveDataHelpers.js';
import { planAccountRelinks } from '../utils/accountLinks.js';
import { rosterEditBlockedReason } from '../utils/rosterGuard.js';

const COLLAPSE_STORAGE_KEY = 'user_management_collapsed';

const ROLE_OPTIONS = [
  { value: 'user', label: 'ผู้ใช้งาน' },
  { value: 'director', label: 'ผู้อำนวยการ' },
  { value: 'admin', label: 'แอดมิน / งานบุคคล' },
];

const UserManagement = ({ employeesData = [] }) => {
  const { users, usersLoaded, updateUsers } = useAuth();

  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState(null);

  const [formUsername, setFormUsername] = useState('');
  const [formPassword, setFormPassword] = useState('');
  const [formRole, setFormRole] = useState('user');
  const [formDisplayName, setFormDisplayName] = useState('');
  const [formEmployeeId, setFormEmployeeId] = useState('');
  const [formError, setFormError] = useState('');
  const [showPassMap, setShowPassMap] = useState({});

  const [logoBase64, setLogoBase64] = useState(localStorage.getItem('app_logo_url') || '');

  // Collapsed by default so the panel does not push the dashboard down.
  // The choice is remembered across sessions.
  const [collapsed, setCollapsed] = useState(
    () => localStorage.getItem(COLLAPSE_STORAGE_KEY) !== 'false'
  );

  const toggleCollapsed = () => {
    setCollapsed(prev => {
      const next = !prev;
      try { localStorage.setItem(COLLAPSE_STORAGE_KEY, String(next)); } catch {}
      return next;
    });
  };

  // Reflect a logo restored from the cloud without requiring a reload.
  useEffect(() => {
    const onRestored = () => setLogoBase64(localStorage.getItem('app_logo_url') || '');
    window.addEventListener('app-settings-restored', onRestored);
    return () => window.removeEventListener('app-settings-restored', onRestored);
  }, []);

  const handleLogoUpload = (e) => {
    const file = e.target.files[0];
    if (file) {
      if (file.size > 2 * 1024 * 1024) {
        alert('ไฟล์ใหญ่เกินไป กรุณาใช้รูปภาพขนาดไม่เกิน 2MB');
        return;
      }
      const reader = new FileReader();
      reader.onloadend = () => {
        setLogoBase64(reader.result);
        try {
          localStorage.setItem('app_logo_url', reader.result);
          // Push to the cloud explicitly so other devices get the new logo,
          // regardless of whether the localStorage patch fired.
          pushSettingsToCloud();
          alert('บันทึกโลโก้เรียบร้อยแล้ว');
        } catch (e) {
          alert('ไม่สามารถบันทึกโลโก้ลงเบราว์เซอร์ได้ เนื่องจากหน่วยความจำเต็มหรือถูกปิดกั้น');
        }
      };
      reader.readAsDataURL(file);
    }
  };

  const handleResetLogo = () => {
    if (window.confirm('คุณแน่ใจหรือไม่ว่าต้องการรีเซ็ตโลโก้กลับเป็นค่าเริ่มต้น?')) {
      setLogoBase64('');
      try {
        localStorage.removeItem('app_logo_url');
        pushSettingsToCloud();
      } catch (e) {}
    }
  };

  const resetForm = () => {
    setFormUsername(''); setFormPassword(''); setFormRole('user');
    setFormDisplayName(''); setFormEmployeeId(''); setFormError(''); setEditId(null);
  };

  const openEdit = (u) => {
    setEditId(u.id);
    setFormUsername(u.username);
    setFormPassword(u.password);
    setFormRole(u.role);
    setFormDisplayName(u.displayName);
    setFormEmployeeId(u.employeeId || '');
    setFormError('');
    setShowForm(true);
  };

  const handleDisplayNameChange = (value) => {
    setFormDisplayName(value);
    if (value.trim()) {
      const clean = (name) => String(name || '').replace(/\s*[([（].*?[)\]）]\s*/g, '').replace(/^(ว่าที่ร้อยตรีหญิง|ว่าที่ร้อยตรี|ว่าที่ร\.ต\.|นาย|นางสาว|นาง|ดร\.|ครูผู้ช่วย|ครู|ผอ\.|ผู้อำนวยการ)\s*/, '').replace(/\s+/g, '').trim();
      const targetClean = clean(value);
      const matched = employeesData.find(emp => clean(emp.name) === targetClean);
      if (matched) {
        setFormEmployeeId(String(matched.id));
      } else {
        setFormEmployeeId('');
      }
    } else {
      setFormEmployeeId('');
    }
  };

  const handleSave = (e) => {
    e.preventDefault();
    setFormError('');
    if (!formUsername.trim()) return setFormError('โปรดระบุชื่อผู้ใช้');
    if (!formPassword.trim()) return setFormError('โปรดระบุรหัสผ่าน');
    if (formPassword.length < 4) return setFormError('รหัสผ่านต้องมีอย่างน้อย 4 ตัวอักษร');

    const duplicate = users.find(
      u => u.username.toLowerCase() === formUsername.trim().toLowerCase() && u.id !== editId
    );
    if (duplicate) return setFormError('ชื่อผู้ใช้นี้ถูกใช้แล้ว');

    const clean = (name) => String(name || '').replace(/\s*[([（].*?[)\]）]\s*/g, '').replace(/^(ว่าที่ร้อยตรีหญิง|ว่าที่ร้อยตรี|ว่าที่ร\.ต\.|นาย|นางสาว|นาง|ดร\.|ครูผู้ช่วย|ครู|ผอ\.|ผู้อำนวยการ)\s*/, '').replace(/\s+/g, '').trim();
    const targetClean = clean(formDisplayName);
    let linkedEmpId = formEmployeeId ? String(formEmployeeId) : null;
    
    if (!linkedEmpId && formDisplayName.trim()) {
      const matched = employeesData.find(emp => clean(emp.name) === targetClean);
      if (matched) {
        linkedEmpId = matched.id;
      }
    }

    if (editId) {
      updateUsers(users.map(u =>
        u.id === editId
          ? { ...u, username: formUsername.trim(), password: formPassword.trim(), role: formRole, displayName: formDisplayName.trim() || formUsername.trim(), employeeId: linkedEmpId }
          : u
      ));
    } else {
      const newUser = {
        id: Date.now(),
        username: formUsername.trim(),
        password: formPassword.trim(),
        role: formRole,
        displayName: formDisplayName.trim() || formUsername.trim(),
        employeeId: linkedEmpId,
      };
      updateUsers([...users, newUser]);
    }
    resetForm();
    setShowForm(false);
  };

  const handleDelete = (userId) => {
    if (!window.confirm('ยืนยันลบผู้ใช้นี้?')) return;
    updateUsers(users.filter(u => u.id !== userId));
  };

  // Accounts that point at the wrong employee and can be moved by name alone.
  const relinkPlan = useMemo(() => planAccountRelinks(users, employeesData), [users, employeesData]);

  const handleAutoRelink = async () => {
    // Relinking by name is only safe against the real roster and the full
    // account list, not a stand-in or this browser's cache.
    const blockedReason = rosterEditBlockedReason({ needsUsers: true, usersLoaded });
    if (blockedReason) {
      safeAlert(`⚠️ ${blockedReason}`);
      return;
    }

    const { relinks, unresolved } = planAccountRelinks(users, employeesData);
    const unresolvedText = unresolved.length > 0
      ? `\n\nแก้อัตโนมัติไม่ได้ ${unresolved.length} บัญชี (กด "แก้ไข" เลือกบุคลากรเอง):\n` +
        unresolved.map(u => `• ${u.username} (${u.displayName}) — ${u.reason}`).join('\n')
      : '';
    if (relinks.length === 0) {
      safeAlert(`📌 ไม่มีบัญชีที่แก้การผูกอัตโนมัติได้${unresolvedText}`);
      return;
    }

    const plan = relinks
      .map(r => `• ${r.username} (${r.displayName}): ${r.fromName || `รหัส ${r.fromEmployeeId} (ไม่มีในรายชื่อ)`} → ${r.toName}`)
      .join('\n');
    if (!safeConfirm(
      `🔗 ยืนยันย้ายการผูกบัญชี ${relinks.length} บัญชี ไปยังบุคลากรที่ชื่อ-นามสกุลตรงกัน?\n\n${plan}` +
      unresolvedText +
      `\n\nหมายเหตุ: ใบลาที่ยื่นไว้ระหว่างที่ผูกผิดจะไม่ถูกย้ายตาม ต้องตรวจแก้เอง`
    )) {
      return;
    }

    const newEmployeeIdByUser = new Map(relinks.map(r => [r.userId, r.toEmployeeId]));
    const result = await updateUsers(users.map(u => (
      newEmployeeIdByUser.has(u.id) ? { ...u, employeeId: newEmployeeIdByUser.get(u.id) } : u
    )));
    if (result && !result.ok) {
      safeAlert(
        `❌ แก้การผูกในเครื่องนี้แล้ว แต่บันทึกขึ้นฐานข้อมูลไม่สำเร็จ\n` +
        `เครื่องอื่นจะยังเห็นการผูกแบบเดิมจนกว่าจะแก้ปัญหานี้\n\n` +
        result.errors.join('\n\n')
      );
      return;
    }
    safeAlert(`✅ แก้การผูกบัญชีเรียบร้อย ${relinks.length} บัญชี`);
  };

  const handleBatchCreateUsers = async () => {
    const unlinkedEmps = employeesData.filter(emp => !users.some(u => String(u.employeeId) === String(emp.id)));
    if (unlinkedEmps.length === 0) {
      alert('📌 บุคลากรทุกคนในระบบมีบัญชีผู้ใช้งานเรียบร้อยแล้ว!');
      return;
    }

    if (!window.confirm(`👥 ยืนยันสร้างบัญชีผู้ใช้งานสำหรับบุคลากรที่ยังไม่มีบัญชีจำนวน ${unlinkedEmps.length} คน โดยอัตโนมัติ?\n\n(Username จะตั้งเป็น "user_[รหัส]" และ Password จะเป็น "1234")`)) {
      return;
    }

    // An older account may already hold "user_<id>"; makeUniqueUsername adds a
    // counter so two people never end up sharing a login name.
    const takenNames = new Set(users.map(u => String(u.username).toLowerCase()));
    const newUsers = unlinkedEmps.map((emp, index) => ({
      id: Date.now() + index,
      username: makeUniqueUsername(emp.id, takenNames),
      password: '1234',
      role: 'user',
      displayName: emp.name,
      employeeId: emp.id
    }));

    const result = await updateUsers([...users, ...newUsers]);

    // A local-only account cannot log in on any other device, so a failed sync
    // must be reported rather than counted as success.
    if (result && !result.ok) {
      alert(
        `❌ สร้างบัญชีในเครื่องนี้แล้ว แต่บันทึกขึ้นฐานข้อมูลไม่สำเร็จ\n` +
        `บัญชีจะยังใช้ล็อกอินจากเครื่องอื่นไม่ได้จนกว่าจะแก้ปัญหานี้\n\n` +
        result.errors.join('\n\n')
      );
      return;
    }

    const renamed = newUsers.filter(u => u.username !== `user_${u.employeeId}`);
    alert(
      `✅ สร้างบัญชีผู้ใช้งานอัตโนมัติสำเร็จ ${newUsers.length} บัญชี!\n\n` +
      `(คุณครูสามารถล็อกอินด้วย Username เช่น user_1, user_2 และรหัสผ่าน 1234)` +
      (renamed.length > 0
        ? `\n\n⚠️ ชื่อผู้ใช้เดิมถูกใช้ไปแล้ว ${renamed.length} รายการ จึงตั้งชื่อใหม่ให้:\n` +
          renamed.map(u => `• ${u.displayName} → ${u.username}`).join('\n')
        : '')
    );
  };

  const input = (value, setter, placeholder, type = 'text') => (
    <input
      type={type} value={value} onChange={e => setter(e.target.value)}
      placeholder={placeholder}
      style={{ width: '100%', padding: '9px 12px', borderRadius: '9px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.85rem', boxSizing: 'border-box' }}
    />
  );

  return (
    <div className="no-print" style={{ marginTop: '8px' }}>
      {/* Collapse toggle */}
      <button
        type="button"
        onClick={toggleCollapsed}
        aria-expanded={!collapsed}
        title={collapsed ? 'กดเพื่อเปิดส่วนตั้งค่าและจัดการบัญชี' : 'กดเพื่อพับเก็บ'}
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '10px',
          flexWrap: 'wrap',
          padding: '12px 18px',
          marginBottom: collapsed ? '0' : '16px',
          background: 'rgba(159,122,234,0.06)',
          border: '1px solid rgba(159,122,234,0.22)',
          borderRadius: '14px',
          color: 'var(--text-main)',
          cursor: 'pointer',
          fontWeight: 700,
          fontSize: '0.9rem',
          textAlign: 'left',
          transition: 'var(--transition-smooth)'
        }}
      >
        <span>⚙️ ตั้งค่าระบบและจัดการบัญชีผู้ใช้งาน ({users.length} บัญชี)</span>
        <span style={{ color: 'var(--primary)', fontSize: '0.8rem', fontWeight: 700, whiteSpace: 'nowrap' }}>
          {collapsed ? '▼ กดเพื่อเปิด' : '▲ พับเก็บ'}
        </span>
      </button>

      {!collapsed && (
      <div className="animate-fade-in">
      {/* Settings Section (Logo) */}
      <div className="glass-panel" style={{ padding: '20px', marginBottom: '20px', borderRadius: '14px' }}>
        <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700, marginBottom: '12px', borderBottom: '1px solid var(--border-color)', paddingBottom: '8px' }}>
          🏫 ตั้งค่าโลโก้ระบบ (สำหรับหน้าล็อคอิน)
        </h3>
        <div style={{ display: 'flex', alignItems: 'center', gap: '16px', flexWrap: 'wrap' }}>
          <div style={{
            width: '64px', height: '64px', borderRadius: '12px',
            background: logoBase64 ? 'transparent' : 'linear-gradient(135deg, var(--primary) 0%, var(--secondary) 100%)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: '1.8rem', overflow: 'hidden'
          }}>
            {logoBase64 ? (
              <img src={logoBase64} alt="App Logo" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            ) : (
              '🏫'
            )}
          </div>
          <div>
            <label style={{
              display: 'inline-block',
              padding: '8px 16px', background: 'var(--primary)', color: '#fff',
              borderRadius: '8px', cursor: 'pointer', fontSize: '0.85rem', fontWeight: 600
            }}>
              อัปโหลดโลโก้ (PNG/JPG)
              <input type="file" accept="image/*" style={{ display: 'none' }} onChange={handleLogoUpload} />
            </label>
            {logoBase64 && (
              <button 
                onClick={handleResetLogo}
                style={{
                  marginLeft: '8px', padding: '8px 16px', background: 'rgba(239,68,68,0.1)', color: 'var(--red)',
                  border: '1px solid rgba(239,68,68,0.3)', borderRadius: '8px', cursor: 'pointer', fontSize: '0.85rem', fontWeight: 600
                }}
              >
                รีเซ็ต
              </button>
            )}
            <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '6px' }}>แนะนำ: ขนาด 200x200px และไฟล์ไม่เกิน 2MB</div>
          </div>
        </div>
      </div>

      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px', flexWrap: 'wrap', gap: '10px' }}>
        <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700 }}>👥 จัดการบัญชีผู้ใช้งาน ({users.length} บัญชี)</h3>
        <div style={{ display: 'flex', gap: '8px' }}>
          {(relinkPlan.relinks.length > 0 || relinkPlan.unresolved.length > 0) && (
            <button
              onClick={handleAutoRelink}
              title="ย้ายบัญชีที่ผูกผิดคนไปยังบุคลากรที่ชื่อ-นามสกุลตรงกันเพียงคนเดียว"
              style={{ padding: '8px 16px', background: 'rgba(245,158,11,0.10)', border: '1px solid rgba(245,158,11,0.35)', color: 'var(--orange, #f59e0b)', borderRadius: '9px', cursor: 'pointer', fontWeight: 700, fontSize: '0.82rem' }}
            >
              🔗 แก้การผูกผิดอัตโนมัติ ({relinkPlan.relinks.length} บัญชี)
            </button>
          )}
          <button
            onClick={handleBatchCreateUsers}
            style={{ padding: '8px 16px', background: 'rgba(6,182,212,0.08)', border: '1px solid rgba(6,182,212,0.25)', color: 'var(--cyan)', borderRadius: '9px', cursor: 'pointer', fontWeight: 700, fontSize: '0.82rem' }}
          >
            ⚡ สร้างบัญชีให้ทุกคนอัตโนมัติ ({employeesData.filter(emp => !users.some(u => String(u.employeeId) === String(emp.id))).length} คน)
          </button>
          <button
            onClick={() => { resetForm(); setShowForm(v => !v); }}
            style={{ padding: '8px 16px', background: showForm ? 'rgba(239,68,68,0.08)' : 'rgba(16,185,129,0.08)', border: `1px solid ${showForm ? 'rgba(239,68,68,0.25)' : 'rgba(16,185,129,0.25)'}`, color: showForm ? 'var(--red)' : 'var(--green)', borderRadius: '9px', cursor: 'pointer', fontWeight: 700, fontSize: '0.82rem' }}
          >
            {showForm ? '✖ ปิดฟอร์ม' : '➕ เพิ่มผู้ใช้ใหม่'}
          </button>
        </div>
      </div>

      {/* Add/Edit Form */}
      {showForm && (
        <form onSubmit={handleSave} className="glass-panel animate-fade-in" style={{ padding: '20px', marginBottom: '20px', borderRadius: '14px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '12px', marginBottom: '14px' }}>
            <div>
              <label style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: 700, display: 'block', marginBottom: '5px' }}>Username</label>
              {input(formUsername, setFormUsername, 'เช่น somchai')}
            </div>
            <div>
              <label style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: 700, display: 'block', marginBottom: '5px' }}>Password</label>
              {input(formPassword, setFormPassword, 'อย่างน้อย 4 ตัว')}
            </div>
            <div>
              <label style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: 700, display: 'block', marginBottom: '5px' }}>ชื่อแสดง</label>
              {input(formDisplayName, handleDisplayNameChange, 'นายสมชาย ใจดี')}
            </div>
            <div>
              <label style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: 700, display: 'block', marginBottom: '5px' }}>บทบาท</label>
              <select value={formRole} onChange={e => setFormRole(e.target.value)} style={{ width: '100%', padding: '9px 12px', borderRadius: '9px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.85rem' }}>
                {ROLE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </div>
            <div>
              <label style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: 700, display: 'block', marginBottom: '5px' }}>ผูกกับบุคลากร (ถ้ามี)</label>
              <select value={formEmployeeId} onChange={e => setFormEmployeeId(e.target.value)} style={{ width: '100%', padding: '9px 12px', borderRadius: '9px', border: '1px solid var(--border-color)', background: 'var(--bg-dark)', color: 'var(--text-main)', fontSize: '0.85rem' }}>
                <option value="">— ไม่ผูก —</option>
                {employeesData.map(emp => <option key={emp.id} value={emp.id}>{emp.name}</option>)}
              </select>
            </div>
          </div>
          {formError && <div style={{ color: 'var(--red)', fontSize: '0.82rem', marginBottom: '10px' }}>⚠️ {formError}</div>}
          <div style={{ display: 'flex', gap: '10px' }}>
            <button type="submit" className="glow-button" style={{ padding: '9px 20px', fontSize: '0.85rem', borderRadius: '9px' }}>
              {editId ? '💾 บันทึกการแก้ไข' : '➕ เพิ่มผู้ใช้'}
            </button>
            <button type="button" onClick={() => { resetForm(); setShowForm(false); }} style={{ padding: '9px 16px', background: 'transparent', border: '1px solid var(--border-color)', color: 'var(--text-muted)', borderRadius: '9px', cursor: 'pointer', fontSize: '0.85rem' }}>
              ยกเลิก
            </button>
          </div>
        </form>
      )}

      {/* User Table */}
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
          <thead>
            <tr style={{ borderBottom: '1px solid var(--border-color)' }}>
              {['Username', 'ชื่อแสดง', 'บทบาท', 'ผูกบุคลากร', 'รหัสผ่าน', 'จัดการ'].map(h => (
                <th key={h} style={{ padding: '10px 12px', textAlign: 'left', color: 'var(--text-muted)', fontWeight: 700, fontSize: '0.75rem' }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {users.map(u => {
              const linked = employeesData.find(emp => String(emp.id) === String(u.employeeId));
              // The account name and the linked employee should be the same
              // person. When they are not, the link points at the wrong id and
              // this user sees someone else's leave records.
              const nameMismatch = Boolean(linked && u.displayName &&
                cleanNameForMatch(u.displayName) !== cleanNameForMatch(linked.name));
              const showPass = showPassMap[u.id];
              return (
                <tr key={u.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.04)', transition: '0.15s' }}
                  onMouseEnter={e => e.currentTarget.style.background = 'rgba(255,255,255,0.03)'}
                  onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                >
                  <td style={{ padding: '10px 12px', fontWeight: 700, color: 'var(--text-main)' }}>{u.username}</td>
                  <td style={{ padding: '10px 12px', color: 'var(--text-main)' }}>{u.displayName}</td>
                  <td style={{ padding: '10px 12px' }}>
                    <span style={{ padding: '3px 10px', borderRadius: '8px', fontSize: '0.72rem', fontWeight: 800, background: `${ROLE_COLORS[u.role]}20`, color: ROLE_COLORS[u.role], border: `1px solid ${ROLE_COLORS[u.role]}40` }}>
                      {ROLE_LABELS[u.role]}
                    </span>
                  </td>
                  <td
                    style={{ padding: '10px 12px', color: nameMismatch ? 'var(--orange, #f59e0b)' : linked ? 'var(--green)' : 'var(--text-muted)', fontSize: '0.8rem', fontWeight: nameMismatch ? 700 : undefined }}
                    title={nameMismatch ? 'ชื่อบัญชีไม่ตรงกับบุคลากรที่ผูกไว้ — กด "แก้ไข" แล้วเลือกบุคลากรให้ถูกคน' : undefined}
                  >
                    {nameMismatch ? `⚠️ ผูกผิดคน: ${linked.name}` : linked ? `✅ ${linked.name}` : '—'}
                  </td>
                  <td style={{ padding: '10px 12px' }}>
                    <span style={{ fontFamily: 'monospace', color: 'var(--text-muted)', fontSize: '0.8rem' }}>
                      {showPass ? u.password : '••••••••'}
                    </span>
                    <button onClick={() => setShowPassMap(m => ({ ...m, [u.id]: !showPass }))}
                      style={{ marginLeft: '6px', background: 'none', border: 'none', cursor: 'pointer', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                      {showPass ? '🙈' : '👁️'}
                    </button>
                  </td>
                  <td style={{ padding: '10px 12px' }}>
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <button onClick={() => openEdit(u)} style={{ padding: '5px 10px', background: 'rgba(159,122,234,0.1)', border: '1px solid rgba(159,122,234,0.25)', color: 'var(--primary)', borderRadius: '7px', cursor: 'pointer', fontSize: '0.75rem', fontWeight: 700 }}>✏️ แก้ไข</button>
                      <button onClick={() => handleDelete(u.id)} style={{ padding: '5px 10px', background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.25)', color: 'var(--red)', borderRadius: '7px', cursor: 'pointer', fontSize: '0.75rem', fontWeight: 700 }}>🗑️ ลบ</button>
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
    </div>
  );
};

export default UserManagement;
