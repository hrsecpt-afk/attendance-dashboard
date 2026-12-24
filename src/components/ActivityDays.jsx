import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  activityProblem, absencesCovered, updateActivities, withActivity, withoutActivity,
} from '../utils/activityDays.js';
import { OVERRIDES_KEY } from '../utils/dailyOverridesSync.js';
import { safeConfirm } from '../utils/leaveDataHelpers.js';

const field = {
  width: '100%', padding: '10px 12px', background: 'var(--bg-dark)', border: '1px solid var(--border-color)',
  color: 'var(--text-main)', borderRadius: '8px', fontSize: '0.88rem',
};
const quiet = {
  padding: '8px 12px', background: 'transparent', border: '1px solid var(--border-color)',
  color: 'var(--text-main)', borderRadius: '8px', fontSize: '0.8rem', cursor: 'pointer',
};
const label = { display: 'block', fontSize: '0.78rem', color: 'var(--text-muted)', marginBottom: '4px' };

const thaiDate = (date) => new Date(`${date}T00:00:00`).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' });
const thaiRange = (a) => (a.start === a.end ? thaiDate(a.start) : `${thaiDate(a.start)} ถึง ${thaiDate(a.end)}`);

const readReports = () => {
  try {
    return JSON.parse(localStorage.getItem(OVERRIDES_KEY) || '{}');
  } catch {
    return {};
  }
};

// Admin: which days the centre worked elsewhere, and who took part.
const ActivityDays = ({ employees, activities, date, onChange, onClose }) => {
  const [draft, setDraft] = useState(null); // the activity being added or edited
  const [search, setSearch] = useState('');
  const [location, setLocation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reports] = useState(readReports);

  const locations = useMemo(
    () => [...new Set(employees.map(e => (e.location || '').trim()))].filter(Boolean).sort((a, b) => a.localeCompare(b, 'th')),
    [employees]
  );
  const shown = employees.filter(e => (!location || (e.location || '').trim() === location) && e.name.includes(search.trim()));
  const chosen = new Set(draft?.employeeIds || []);
  const covered = draft && draft.start && draft.end ? absencesCovered(draft, reports) : [];
  const nameOf = (id) => employees.find(e => String(e.id) === id)?.name || id;

  const choose = (ids, on) => {
    const next = new Set(chosen);
    ids.forEach(id => (on ? next.add(id) : next.delete(id)));
    setDraft({ ...draft, employeeIds: [...next] });
  };
  const edit = (activity) => { setError(''); setSearch(''); setLocation(''); setDraft(activity); };

  const store = async (change) => {
    setBusy(true);
    setError('');
    try {
      onChange(await updateActivities(change));
      setDraft(null);
    } catch (e) {
      console.error('Failed to store activity days', e);
      setError(`❌ ${e.message}`);
    } finally {
      setBusy(false);
    }
  };
  const submit = (e) => {
    e.preventDefault();
    const activity = { ...draft, name: draft.name.trim() };
    const problem = activityProblem(activity);
    if (problem) setError(`⚠️ ${problem}`);
    else store(list => withActivity(list, activity));
  };
  const remove = (activity) => {
    if (safeConfirm(`ลบกิจกรรม "${activity.name}"? ผู้เข้าร่วมที่ไม่ได้สแกนจะกลับไปขึ้นว่าขาด`)) store(list => withoutActivity(list, activity.id));
  };

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="วันกิจกรรม" className="no-print" style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.65)', zIndex: 2000, overflowY: 'auto', padding: '20px 12px' }}>
      <div className="glass-panel" style={{ maxWidth: '720px', margin: '0 auto', padding: '20px', background: 'var(--bg-modal)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', marginBottom: '6px' }}>
          <h3 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 800 }}>🎪 วันกิจกรรม</h3>
          <button type="button" onClick={onClose} style={quiet}>✕ ปิด</button>
        </div>
        <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', margin: '0 0 16px', lineHeight: 1.6 }}>
          ผู้เข้าร่วมที่ไม่ได้สแกนจะนับเป็นไปราชการแทนขาด ถ้ามีสแกน ใบลาที่อนุมัติแล้ว หรือสถานะที่แก้ด้วยมือ ระบบจะใช้ข้อมูลนั้นก่อน
        </p>
        {error && <div role="alert" style={{ color: 'var(--red)', fontWeight: 700, fontSize: '0.85rem', marginBottom: '12px' }}>{error}</div>}

        {activities === null ? (
          <div style={{ padding: '24px 0', textAlign: 'center', color: 'var(--text-muted)' }}>
            ยังอ่านวันกิจกรรมจากระบบคลาวด์ไม่สำเร็จ กรุณารีเฟรชหน้าแล้วลองใหม่
          </div>
        ) : !draft ? (
          <>
            <button
              type="button"
              className="glow-button"
              onClick={() => edit({ id: `act_${Date.now()}`, name: '', start: date, end: date, employeeIds: [] })}
              style={{ marginBottom: '14px' }}
            >
              ➕ เพิ่มกิจกรรม
            </button>
            {activities.length === 0 && <div style={{ padding: '16px 0', color: 'var(--text-muted)', fontSize: '0.88rem' }}>ยังไม่มีกิจกรรม</div>}
            {activities.map(a => (
              <div key={a.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', padding: '12px 0', borderTop: '1px solid var(--border-color)' }}>
                <div>
                  <div style={{ fontWeight: 700 }}>{a.name}</div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>{thaiRange(a)} · ผู้เข้าร่วม {a.employeeIds.length} คน</div>
                </div>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button type="button" onClick={() => edit(a)} disabled={busy} style={quiet}>✏️ แก้ไข</button>
                  <button type="button" onClick={() => remove(a)} disabled={busy} style={{ ...quiet, color: 'var(--red)' }}>🗑️ ลบ</button>
                </div>
              </div>
            ))}
          </>
        ) : (
          <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div>
              <label htmlFor="activity-name" style={label}>ชื่อกิจกรรม</label>
              <input id="activity-name" value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} placeholder="เช่น เข้าค่ายที่จังหวัดนครนายก" style={field} />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '12px' }}>
              <div>
                <label htmlFor="activity-start" style={label}>ตั้งแต่วันที่</label>
                <input id="activity-start" type="date" value={draft.start} onChange={e => setDraft({ ...draft, start: e.target.value, end: draft.end < e.target.value ? e.target.value : draft.end })} style={field} />
              </div>
              <div>
                <label htmlFor="activity-end" style={label}>ถึงวันที่</label>
                <input id="activity-end" type="date" min={draft.start} value={draft.end} onChange={e => setDraft({ ...draft, end: e.target.value })} style={field} />
              </div>
            </div>

            <fieldset style={{ border: '1px solid var(--border-color)', borderRadius: '10px', padding: '12px', minWidth: 0 }}>
              <legend style={{ fontSize: '0.85rem', fontWeight: 700, padding: '0 6px' }}>ผู้เข้าร่วม ({chosen.size} คน)</legend>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px', marginBottom: '10px' }}>
                <input aria-label="ค้นหาชื่อ" value={search} onChange={e => setSearch(e.target.value)} placeholder="ค้นหาชื่อ" style={field} />
                <select aria-label="สถานที่ปฏิบัติงาน" value={location} onChange={e => setLocation(e.target.value)} style={field}>
                  <option value="">ทุกสถานที่ปฏิบัติงาน</option>
                  {locations.map(l => <option key={l} value={l}>{l}</option>)}
                </select>
              </div>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '8px' }}>
                <button type="button" onClick={() => choose(shown.map(e => String(e.id)), true)} style={quiet}>เลือก {shown.length} คนที่แสดง</button>
                <button type="button" onClick={() => choose(shown.map(e => String(e.id)), false)} style={quiet}>ไม่เลือกคนที่แสดง</button>
              </div>
              <div style={{ maxHeight: '260px', overflowY: 'auto' }}>
                {shown.map(e => (
                  <label key={e.id} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 4px', fontSize: '0.86rem', cursor: 'pointer' }}>
                    <input type="checkbox" checked={chosen.has(String(e.id))} onChange={ev => choose([String(e.id)], ev.target.checked)} style={{ width: '18px', height: '18px', flexShrink: 0, accentColor: 'var(--primary)' }} />
                    <span>{e.name}</span>
                  </label>
                ))}
                {shown.length === 0 && <div style={{ padding: '12px 4px', color: 'var(--text-muted)', fontSize: '0.85rem' }}>ไม่พบชื่อนี้</div>}
              </div>
            </fieldset>

            <details open={covered.length > 0 && covered.length <= 12} style={{ fontSize: '0.84rem' }}>
              <summary style={{ cursor: 'pointer', fontWeight: 600 }}>
                รายงานที่บันทึกไว้แล้วจะเปลี่ยนจากขาดเป็นไปราชการ {covered.length} รายการ
              </summary>
              <ul style={{ margin: '6px 0 0 18px', lineHeight: 1.7 }}>
                {covered.map(c => <li key={`${c.date}-${c.id}`}>{thaiDate(c.date)}: {nameOf(c.id)}</li>)}
              </ul>
              {covered.length > 0 && <div style={{ marginTop: '6px', color: 'var(--yellow)' }}>ตรวจว่าทุกคนในรายการนี้ไปงานจริง ถ้าไม่ได้ไป ให้เอาชื่อออก</div>}
            </details>

            <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
              <button type="button" onClick={() => { setDraft(null); setError(''); }} disabled={busy} style={quiet}>ยกเลิก</button>
              <button type="submit" className="glow-button" disabled={busy}>{busy ? '⏳ กำลังบันทึก...' : '💾 บันทึกกิจกรรม'}</button>
            </div>
          </form>
        )}
      </div>
    </div>,
    document.body
  );
};

export default ActivityDays;
