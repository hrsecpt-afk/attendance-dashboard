import React, { useEffect, useState } from 'react';
import { getAppState } from '../utils/appState.js';
import { signatureStateKey, parseSignatureRecord } from '../utils/leaveSignature.js';
import { extractApplicantEmail, sendApprovedLeaveEmail } from '../utils/approvedLeaveEmail.js';
import { createPortal } from 'react-dom';
import { getSupabaseConfig } from '../config/supabaseConfig.js';
import { fiscalYearOf } from '../utils/fiscalYear.js';
import { cleanLeaveReason, lastLeaveOf, leaveTakenOf, ordinationOf } from '../utils/leaveReason.js';
import { leaveTypeOf } from '../utils/leaveTypes.js';
import { FORM_FONT_FAMILY, saveFormPdf, formPdfDataUri } from '../utils/formPdf.js';

// autoSendEmail: right after the director signs an approval, email this form
// to the requester once it has rendered (with the signature in it).
// Pieces of the official forms: a filled-in blank, a tick box, a Thai date
const Fill = ({ children, bold }) => (
  <span style={{ borderBottom: '1px dotted #000', padding: '0 8px', fontWeight: bold ? 'bold' : 'normal' }}>{children || '........................'}</span>
);
const Tick = ({ on }) => (
  <span style={{ display: 'inline-block', width: '14px', height: '14px', border: '1px solid #000', textAlign: 'center', lineHeight: '12px', fontSize: '10pt', verticalAlign: 'middle', marginRight: '4px' }}>
    {on ? '✓' : ''}
  </span>
);
const ThaiDate = ({ parts, bold }) => (
  <><Fill bold={bold}>{parts.day}</Fill> เดือน <Fill bold={bold}>{parts.month}</Fill> พ.ศ. <Fill bold={bold}>{parts.year}</Fill></>
);
// The form already says วัด
const withoutWat = (name) => String(name || '').replace(/^วัด\s*/, '');

const PrintableLeavePdf = ({ request, onClose, autoSendEmail = false, emailScriptUrl = '' }) => {
  const [mobilePreviewScale, setMobilePreviewScale] = useState(1);
  // The director's signature for this request, loaded only when its form is opened.
  const [signatureRecord, setSignatureRecord] = useState(null);
  const [signatureChecked, setSignatureChecked] = useState(false);
  useEffect(() => {
    if (!request?.id) return undefined;
    let alive = true;
    getAppState(signatureStateKey(request.id))
      .then(value => { if (alive) setSignatureRecord(parseSignatureRecord(value)); })
      .catch(() => {})
      .finally(() => { if (alive) setSignatureChecked(true); });
    return () => { alive = false; };
  }, [request?.id]);
  const [mounted, setMounted] = useState(false);
  const [showAttachment, setShowAttachment] = useState(false);

  // The attachment is a base64 data URI averaging ~736 kB, so the list screens that open
  // this modal deliberately leave attachment_url out of their queries — pulling it for
  // every row is what drained the project's egress quota. It is fetched here instead, for
  // the one request actually being printed. A parent that still passes the column through
  // is honoured as-is, so nothing refetches needlessly.
  const [attachmentUrl, setAttachmentUrl] = useState(
    'attachment_url' in (request || {}) ? request.attachment_url : null
  );

  useEffect(() => {
    if (!request || 'attachment_url' in request || !request.id) return;

    let cancelled = false;
    (async () => {
      try {
        const cfg = getSupabaseConfig();
        if (!cfg) return;
        const res = await fetch(
          `${cfg.url}/rest/v1/leave_requests?select=attachment_url&id=eq.${request.id}&limit=1`,
          { headers: { 'apikey': cfg.key, 'Authorization': `Bearer ${cfg.key}` } }
        );
        if (!res.ok) return;
        const rows = await res.json();
        if (!cancelled) setAttachmentUrl(rows?.[0]?.attachment_url || null);
      } catch (e) {
        console.error('Failed to load leave attachment', e);
      }
    })();

    return () => { cancelled = true; };
  }, [request]);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    const updateMobilePreviewScale = () => {
      if (typeof window === 'undefined') return;
      const pageWidth = 794;
      const pageHeight = 1123;
      const viewport = window.visualViewport;
      const viewportWidth = viewport?.width || window.innerWidth;
      const viewportHeight = viewport?.height || window.innerHeight;
      const isMobile = viewportWidth <= 768;

      if (!isMobile) {
        setMobilePreviewScale(1);
        return;
      }

      const actionHeight = 96;
      const availableWidth = Math.max(viewportWidth - 16, 280);
      const availableHeight = Math.max(viewportHeight - actionHeight - 12, 420);
      setMobilePreviewScale(Math.min(availableWidth / pageWidth, availableHeight / pageHeight, 1));
    };

    updateMobilePreviewScale();
    window.addEventListener('resize', updateMobilePreviewScale);
    window.addEventListener('orientationchange', updateMobilePreviewScale);
    window.visualViewport?.addEventListener('resize', updateMobilePreviewScale);
    window.visualViewport?.addEventListener('scroll', updateMobilePreviewScale);
    return () => {
      window.removeEventListener('resize', updateMobilePreviewScale);
      window.removeEventListener('orientationchange', updateMobilePreviewScale);
      window.visualViewport?.removeEventListener('resize', updateMobilePreviewScale);
      window.visualViewport?.removeEventListener('scroll', updateMobilePreviewScale);
    };
  }, []);

  const parseDateThaiParts = (dateStr) => {
    if (!dateStr) return { day: '.......', month: '................', year: '.......' };
    try {
      const date = new Date(dateStr);
      if (isNaN(date.getTime())) return { day: '.......', month: '................', year: '.......' };
      const months = [
        "มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน",
        "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"
      ];
      return {
        day: date.getDate().toString(),
        month: months[date.getMonth()],
        year: (date.getFullYear() + 543).toString()
      };
    } catch (e) {
      return { day: '.......', month: '................', year: '.......' };
    }
  };

  const docDate = parseDateThaiParts(request.created_at || new Date());
  const startDateThai = parseDateThaiParts(request.start_date);
  const leaveFiscalYear = fiscalYearOf(request.start_date);
  const endDateThai = parseDateThaiParts(request.end_date);
  
  const lastLeave = lastLeaveOf(request);
  const lastStartThai = parseDateThaiParts(lastLeave.start);
  const lastEndThai = parseDateThaiParts(lastLeave.end);

  const type = leaveTypeOf(request.leave_type);
  const isVacation = type?.field === 'vacation';
  const isSick = type?.field === 'sick';
  const isPersonal = type?.field === 'personal';
  const isMaternity = type?.field === 'maternity';
  const isOrdination = type?.field === 'ordination';
  const ordination = isOrdination ? ordinationOf(request) : null;
  // 'ลาป่วย (ครึ่งวันเช้า)' as it is; older rows hold only 'sick'
  const subject = `ขอ${type?.field === request.leave_type ? type.name : request.leave_type || 'ลา'}`;

  const cleanReason = cleanLeaveReason(request.reason);

  // Parse director feedback, signature and timestamp. The signature drawn when
  // the director decided is its own record (see leaveSignature.js), shown only
  // for the decision it was drawn for; [SIGNATURE:]/[SIGNED_AT:] in the comment
  // remain readable for anything stored that way.
  const rawComment = request.director_comment || '';
  const signatureForThisDecision = signatureRecord && signatureRecord.status === request.status ? signatureRecord : null;
  const signatureImg = signatureForThisDecision?.image || rawComment.match(/\[SIGNATURE:(.*?)\]/)?.[1] || null;
  const signedAt = signatureForThisDecision?.signedAt || rawComment.match(/\[SIGNED_AT:(.*?)\]/)?.[1] || null;
  const cleanComment = rawComment
    .replace(/\[SIGNATURE:.*?\]/g, '')
    .replace(/\[SIGNED_AT:.*?\]/g, '')
    .trim();

  const signedDateThai = signedAt ? parseDateThaiParts(signedAt) : { day: '.......', month: '................', year: '.......' };

  // Calculate statistics for the table
  const isLastSick = Boolean(lastLeave.type?.includes('ป่วย'));
  const isLastPersonal = Boolean(lastLeave.type?.includes('กิจ'));
  const isLastMaternity = Boolean(lastLeave.type?.includes('คลอด'));

  // Before this was recorded with the request, all there is to go by is the
  // previous leave.
  const taken = leaveTakenOf(request) || {
    sick: isLastSick ? lastLeave.days || 0 : 0,
    personal: isLastPersonal ? lastLeave.days || 0 : 0,
    maternity: isLastMaternity ? lastLeave.days || 0 : 0,
  };
  const leaveTable = [['sick', 'ป่วย'], ['personal', 'กิจส่วนตัว'], ['maternity', 'คลอดบุตร']].map(([field, name]) => {
    const now = type?.field === field ? Number(request.days) || 0 : 0;
    return { field, name, before: taken[field], now, total: parseFloat((taken[field] + now).toFixed(1)) };
  });

  // Attachments arrive in two shapes: an https URL for anything uploaded to Cloudinary,
  // and a base64 data URI for the older rows written before that change (plus the local
  // preview shown before a request is saved). Both still have to render.
  const hasAttachment = Boolean(attachmentUrl);
  const isImageAttachment =
    attachmentUrl?.startsWith('data:image') ||
    /^https?:\/\/\S+\.(jpe?g|png|gif|webp|bmp|heic|heif)(\?|#|$)/i.test(attachmentUrl || '');
  const isPdfAttachment =
    attachmentUrl?.startsWith('data:application/pdf') ||
    /^https?:\/\/\S+\.pdf(\?|#|$)/i.test(attachmentUrl || '');

  const [downloadingPdf, setDownloadingPdf] = useState(false);

  const pdfFilename = () => {
    const cleanEmpName = (request.employee_name || 'ใบลา').replace(/\s+/g, '_');
    const cleanType = (request.leave_type || 'ขอลา').replace(/\s+/g, '_');
    return `${cleanType}_${cleanEmpName}_${request.start_date || 'doc'}.pdf`;
  };

  // ── Emailing the approved form to the requester ──
  const applicantEmail = extractApplicantEmail(request.reason);
  const canEmail = request.status === 'approved' && Boolean(applicantEmail) && Boolean(emailScriptUrl);
  const [emailStatus, setEmailStatus] = useState(null); // { state: 'sending' | 'sent' | 'failed', ... }
  const autoEmailStartedRef = React.useRef(false);
  const EMAIL_ERRORS = {
    not_configured: 'ยังไม่ได้ตั้งค่าลิงก์สคริปต์ส่งอีเมล',
    network: 'เชื่อมต่อสคริปต์ส่งอีเมลไม่ได้',
    not_approved: 'ใบลานี้ยังไม่ได้รับการอนุมัติในฐานข้อมูล',
    no_email: 'ผู้ขอไม่ได้กรอกอีเมลไว้',
    send_limit: 'ส่งอีเมลใบลานี้ครบจำนวนครั้งที่กำหนดแล้ว',
    script_error: 'สคริปต์ส่งอีเมลทำงานผิดพลาด',
    bad_request: 'ข้อมูลที่ส่งไม่ครบ',
  };

  const handleSendEmail = async () => {
    const element = document.getElementById('print-area');
    if (!element || !canEmail) return;
    setEmailStatus({ state: 'sending' });
    try {
      const filename = pdfFilename();
      const pdfDataUri = await formPdfDataUri(element, filename);
      const res = await sendApprovedLeaveEmail({ scriptUrl: emailScriptUrl, requestId: request.id, filename, pdfDataUri });
      setEmailStatus(res.ok ? { state: 'sent', to: res.sentTo } : { state: 'failed', error: res.error });
    } catch (err) {
      console.error('Failed to build the PDF for email', err);
      setEmailStatus({ state: 'failed', error: 'pdf' });
    }
  };

  useEffect(() => {
    if (!autoSendEmail || autoEmailStartedRef.current || !mounted || !signatureChecked || !canEmail) return undefined;
    autoEmailStartedRef.current = true;
    // Give the signature image a moment to paint before the page is captured.
    const timer = setTimeout(handleSendEmail, 700);
    return () => clearTimeout(timer);
  }, [autoSendEmail, mounted, signatureChecked, canEmail]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleDownloadPdf = async () => {
    const element = document.getElementById('print-area');
    if (!element) return;
    setDownloadingPdf(true);
    const filename = pdfFilename();

    try {
      await saveFormPdf(element, filename);
    } catch (err) {
      console.error('Failed to download PDF directly, opening print dialog', err);
      window.print();
    } finally {
      setDownloadingPdf(false);
    }
  };

  const previewModal = (
    <div className="print-modal-overlay">
      <div className="print-modal-actions no-print" style={{
        position: 'fixed',
        top: '20px',
        right: '20px',
        zIndex: 9999,
        display: 'flex',
        flexWrap: 'wrap',
        maxWidth: 'calc(100vw - 40px)',
        gap: '10px',
        background: 'rgba(0,0,0,0.85)',
        padding: '12px 18px',
        borderRadius: '12px',
        boxShadow: '0 4px 20px rgba(0,0,0,0.5)',
        alignItems: 'center'
      }}>
        <span style={{ color: '#fff', fontSize: '0.85rem', fontWeight: 600 }}>👁️ ตัวอย่างใบลาขออนุมัติออนไลน์</span>
        {canEmail && (
          <button
            onClick={handleSendEmail}
            disabled={emailStatus?.state === 'sending'}
            style={{ padding: '8px 16px', background: '#f59e0b', border: 'none', color: '#111', borderRadius: '8px', cursor: emailStatus?.state === 'sending' ? 'not-allowed' : 'pointer', fontWeight: 'bold', fontSize: '0.8rem' }}
          >
            {emailStatus?.state === 'sending' ? '⏳ กำลังส่งอีเมล...' : emailStatus?.state === 'sent' ? '📧 ส่งอีกครั้ง' : '📧 ส่งใบลาทางอีเมล'}
          </button>
        )}
        {emailStatus?.state === 'sent' && (
          <span role="status" style={{ color: '#34d399', fontSize: '0.8rem', fontWeight: 700 }}>✅ ส่งใบลาไปที่อีเมลผู้ขอแล้ว ({emailStatus.to})</span>
        )}
        {emailStatus?.state === 'failed' && (
          <span role="alert" style={{ color: '#fca5a5', fontSize: '0.8rem', fontWeight: 700 }}>⚠️ ส่งอีเมลไม่สำเร็จ: {EMAIL_ERRORS[emailStatus.error] || 'สร้างไฟล์ PDF ไม่สำเร็จ'}</span>
        )}
        {autoSendEmail && request.status === 'approved' && !applicantEmail && (
          <span style={{ color: '#fcd34d', fontSize: '0.8rem', fontWeight: 700 }}>ℹ️ ผู้ขอไม่ได้กรอกอีเมลไว้ จึงไม่ได้ส่งอีเมล</span>
        )}
        <button
          onClick={handleDownloadPdf}
          disabled={downloadingPdf}
          style={{
            padding: '8px 16px',
            background: '#2563eb',
            border: 'none',
            color: '#fff',
            borderRadius: '8px',
            cursor: downloadingPdf ? 'not-allowed' : 'pointer',
            fontWeight: 'bold',
            fontSize: '0.8rem',
            display: 'flex',
            alignItems: 'center',
            gap: '6px'
          }}
        >
          {downloadingPdf ? '⏳ กำลังสร้าง PDF...' : '📥 ดาวน์โหลด PDF'}
        </button>
        <button
          onClick={() => window.print()}
          style={{
            padding: '8px 16px',
            background: '#10b981',
            border: 'none',
            color: '#fff',
            borderRadius: '8px',
            cursor: 'pointer',
            fontWeight: 'bold',
            fontSize: '0.8rem',
            display: 'flex',
            alignItems: 'center',
            gap: '6px'
          }}
        >
          🖨️ สั่งพิมพ์ใบลา
        </button>
        {hasAttachment && (
          <button
            onClick={() => setShowAttachment(true)}
            style={{ padding: '8px 16px', background: '#8b5cf6', border: 'none', color: '#fff', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold', fontSize: '0.8rem' }}
          >
            📎 ดูเอกสารแนบ
          </button>
        )}
        <button onClick={onClose} style={{ padding: '8px 16px', background: '#ef4444', border: 'none', color: '#fff', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold', fontSize: '0.8rem' }}>✕ ปิดตัวอย่าง</button>
      </div>

      {showAttachment && (
        <div className="attachment-viewer no-print" onClick={() => setShowAttachment(false)}>
          <div className="attachment-viewer-panel" onClick={(e) => e.stopPropagation()}>
            <div className="attachment-viewer-header">
              <strong>📎 เอกสารแนบใบลา</strong>
              <button onClick={() => setShowAttachment(false)}>✕ ปิด</button>
            </div>
            {isImageAttachment ? (
              <img src={attachmentUrl} alt="เอกสารแนบใบลา" className="attachment-viewer-image" />
            ) : isPdfAttachment ? (
              <div className="attachment-viewer-file">
                <div style={{ fontSize: '2rem' }}>📄</div>
                <div>ไฟล์ PDF แนบมากับใบลา</div>
                <a href={attachmentUrl} download="เอกสารแนบ.pdf">ดาวน์โหลดไฟล์ PDF</a>
              </div>
            ) : (
              <div className="attachment-viewer-file">
                <div style={{ fontSize: '2rem' }}>📁</div>
                <div>{attachmentUrl.replace('file://', '')}</div>
              </div>
            )}
          </div>
        </div>
      )}

      <div
        className="printable-document-frame"
        style={{
          '--mobile-preview-scale': mobilePreviewScale,
          '--mobile-preview-width': `${794 * mobilePreviewScale}px`,
          '--mobile-preview-height': `${1123 * mobilePreviewScale}px`,
          boxShadow: '0 4px 20px rgba(0,0,0,0.2)'
        }}
      >
      <div id="print-area" className="printable-document" style={{
        background: '#fff',
        color: '#000',
        padding: '1.2cm 1.8cm 1.0cm 1.8cm',
        width: '210mm',
        minHeight: '297mm',
        margin: '0 auto',
        fontFamily: FORM_FONT_FAMILY,
        fontSize: '15pt',
        lineHeight: '1.32',
        position: 'relative',
        boxSizing: 'border-box'
      }}>
        
        {/* Document Title */}
        <div style={{ textAlign: 'center', fontWeight: 'bold', fontSize: '18pt', marginBottom: '6px' }}>
          {isVacation ? 'ใบลาพักผ่อน' : isOrdination ? 'ใบลาอุปสมบท' : 'ใบลาป่วย ลาคลอดบุตร ลากิจส่วนตัว'}
        </div>

        {/* Header Block: Top Right */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', marginBottom: '8px' }}>
          <div style={{ width: '310px', textAlign: 'left', lineHeight: '1.4' }}>
            <div>ศูนย์การศึกษาพิเศษ ประจำจังหวัดปทุมธานี</div>
            <div style={{ display: 'flex', gap: '4px' }}>
              วันที่ <span style={{ borderBottom: '1px dotted #000', minWidth: '35px', textAlign: 'center', fontWeight: 'bold' }}>{docDate.day}</span> 
              เดือน <span style={{ borderBottom: '1px dotted #000', minWidth: '80px', textAlign: 'center', fontWeight: 'bold' }}>{docDate.month}</span> 
              พ.ศ. <span style={{ borderBottom: '1px dotted #000', minWidth: '45px', textAlign: 'center', fontWeight: 'bold' }}>{docDate.year}</span>
            </div>
          </div>
        </div>

        {/* Subject & To Block */}
        <div style={{ marginBottom: '5px' }}>
          <strong>เรื่อง</strong> {subject}
        </div>
        <div style={{ marginBottom: '10px' }}>
          <strong>เรียน</strong> ผู้อำนวยการศูนย์การศึกษาพิเศษ ประจำจังหวัดปทุมธานี
        </div>

        {/* Form Body Context */}
        {isVacation ? (
          /* VACATION LEAVE FORM CONTENT */
          <div style={{ lineHeight: '1.4', marginBottom: '10px' }}>
            <div style={{ textIndent: '1.5cm', marginBottom: '4px' }}>
              ข้าพเจ้า <span style={{ borderBottom: '1px dotted #000', padding: '0 8px', fontWeight: 'bold' }}>{request.employee_name}</span> 
              ตำแหน่ง <span style={{ borderBottom: '1px dotted #000', padding: '0 8px' }}>{request.position || 'พนักงาน'}</span>
            </div>
            <div style={{ marginBottom: '4px' }}>
              สังกัด <span style={{ borderBottom: '1px dotted #000', padding: '0 8px' }}>ศูนย์การศึกษาพิเศษ ประจำจังหวัดปทุมธานี สำนักบริหารงานการศึกษาพิเศษ</span>
            </div>
            <div style={{ marginBottom: '4px' }}>
              มีวันลาพักผ่อนสะสมปี {leaveFiscalYear - 1} <span style={{ borderBottom: '1px dotted #000', padding: '0 8px', fontWeight: 'bold' }}>{request.vacation_accumulated || 0}</span> วันทำการ 
              มีสิทธิ์วันลาพักผ่อนปี {leaveFiscalYear} <span style={{ borderBottom: '1px dotted #000', padding: '0 8px', fontWeight: 'bold' }}>{request.vacation_quota_current_year || 10}</span> วันทำการ 
              รวมวันลาพักผ่อนทั้งหมด <span style={{ borderBottom: '1px dotted #000', padding: '0 8px', fontWeight: 'bold' }}>{request.vacation_quota_total || 10}</span> วันทำการ
            </div>
            <div style={{ marginBottom: '4px' }}>
              ลาพักผ่อนมาแล้ว <span style={{ borderBottom: '1px dotted #000', padding: '0 8px', fontWeight: 'bold' }}>{request.vacation_taken || 0}</span> วันทำการ 
              สิทธิ์วันลาพักผ่อนคงเหลือปี {leaveFiscalYear} <span style={{ borderBottom: '1px dotted #000', padding: '0 8px', fontWeight: 'bold' }}>{request.vacation_remaining || 0}</span> วันทำการ
            </div>
            <div style={{ marginBottom: '4px' }}>
              ขอลาพักผ่อนตั้งแต่วันที่ <span style={{ borderBottom: '1px dotted #000', padding: '0 8px', fontWeight: 'bold' }}>{startDateThai.day}</span> 
              เดือน <span style={{ borderBottom: '1px dotted #000', padding: '0 8px', fontWeight: 'bold' }}>{startDateThai.month}</span> 
              พ.ศ. <span style={{ borderBottom: '1px dotted #000', padding: '0 8px', fontWeight: 'bold' }}>{startDateThai.year}</span> 
              ถึงวันที่ <span style={{ borderBottom: '1px dotted #000', padding: '0 8px', fontWeight: 'bold' }}>{endDateThai.day}</span> 
              เดือน <span style={{ borderBottom: '1px dotted #000', padding: '0 8px', fontWeight: 'bold' }}>{endDateThai.month}</span> 
              พ.ศ. <span style={{ borderBottom: '1px dotted #000', padding: '0 8px', fontWeight: 'bold' }}>{endDateThai.year}</span> 
              มีกำหนด <span style={{ borderBottom: '1px dotted #000', padding: '0 8px', fontWeight: 'bold' }}>{request.days}</span> วัน
            </div>
            <div style={{ marginBottom: '4px' }}>
              ในระหว่างลาจะติดต่อข้าพเจ้าได้ที่ <span style={{ borderBottom: '1px dotted #000', padding: '0 8px' }}>{request.address || '-'}</span>
            </div>
            <div style={{ marginBottom: '10px' }}>
              หมายเลขโทรศัพท์ <span style={{ borderBottom: '1px dotted #000', padding: '0 8px', fontWeight: 'bold' }}>{request.phone || '-'}</span>
            </div>
          </div>
        ) : isOrdination ? (
          /* ORDINATION LEAVE FORM CONTENT (แบบใบลาอุปสมบท) */
          <div style={{ lineHeight: '1.5', marginBottom: '14px' }}>
            <div style={{ textIndent: '1.5cm', marginBottom: '4px' }}>
              ข้าพเจ้า <Fill bold>{request.employee_name}</Fill> ตำแหน่ง <Fill>{request.position || 'พนักงาน'}</Fill>
            </div>
            <div style={{ marginBottom: '4px' }}>
              สังกัด <Fill>ศูนย์การศึกษาพิเศษ ประจำจังหวัดปทุมธานี สำนักบริหารงานการศึกษาพิเศษ</Fill>
            </div>
            <div style={{ marginBottom: '4px' }}>
              เกิดวันที่ <ThaiDate parts={parseDateThaiParts(ordination.birthDate)} /> เข้ารับราชการเมื่อวันที่ <ThaiDate parts={parseDateThaiParts(ordination.serviceStart)} />
            </div>
            <div style={{ marginBottom: '4px' }}>
              ข้าพเจ้า <Tick on={ordination.ordainedBefore === 'no'} /> ยังไม่เคย&nbsp;&nbsp;<Tick on={ordination.ordainedBefore === 'yes'} /> เคย อุปสมบท
              บัดนี้มีศรัทธาจะอุปสมบทในพระพุทธศาสนา
            </div>
            <div style={{ marginBottom: '4px' }}>
              ณ วัด <Fill bold>{withoutWat(ordination.temple)}</Fill> ตั้งอยู่ ณ <Fill>{ordination.templeAddress}</Fill> หมายเลขโทรศัพท์ <Fill>{ordination.templePhone}</Fill>
            </div>
            <div style={{ marginBottom: '4px' }}>
              กำหนดอุปสมบทวันที่ <ThaiDate parts={parseDateThaiParts(ordination.ordinationDate)} /> และจะจำพรรษาอยู่ ณ วัด <Fill>{withoutWat(ordination.stayTemple)}</Fill> ตั้งอยู่ ณ <Fill>{ordination.stayAddress}</Fill>
            </div>
            <div style={{ marginBottom: '4px' }}>
              จึงขออนุญาตลาอุปสมบท ตั้งแต่วันที่ <ThaiDate bold parts={startDateThai} /> ถึงวันที่ <ThaiDate bold parts={endDateThai} /> มีกำหนด <Fill bold>{request.days}</Fill> วัน
            </div>
            <div style={{ marginBottom: '4px' }}>
              ในระหว่างลาจะติดต่อข้าพเจ้าได้ที่ <Fill>{request.address || '-'}</Fill> หมายเลขโทรศัพท์ <Fill bold>{request.phone || '-'}</Fill>
            </div>
          </div>
        ) : (
          /* SICK/PERSONAL/MATERNITY LEAVE FORM CONTENT */
          <div style={{ lineHeight: '1.4', marginBottom: '8px' }}>
            <div style={{ textIndent: '1.5cm', marginBottom: '4px' }}>
              ข้าพเจ้า <span style={{ borderBottom: '1px dotted #000', padding: '0 8px', fontWeight: 'bold' }}>{request.employee_name}</span> 
              ตำแหน่ง <span style={{ borderBottom: '1px dotted #000', padding: '0 8px' }}>{request.position || 'พนักงาน'}</span>
            </div>
            <div style={{ marginBottom: '4px' }}>
              สังกัด <span style={{ borderBottom: '1px dotted #000', padding: '0 8px' }}>ศูนย์การศึกษาพิเศษ ประจำจังหวัดปทุมธานี สำนักบริหารงานการศึกษาพิเศษ</span>
            </div>

            <div style={{ margin: '4px 0 6px 0', display: 'flex', alignItems: 'center' }}>
              <div style={{ flexShrink: 0, paddingLeft: '1.5cm', marginRight: '12px', whiteSpace: 'nowrap' }}>ขอลา</div>
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '3px' }}>
                <div style={{ display: 'flex', alignItems: 'center' }}>
                  <span style={{ display: 'inline-block', width: '14px', height: '14px', border: '1px solid #000', textAlign: 'center', lineHeight: '12px', fontSize: '10pt', marginRight: '6px', flexShrink: 0 }}>
                    {isSick ? '✓' : ''}
                  </span>
                  <span style={{ width: '64px', flexShrink: 0, whiteSpace: 'nowrap' }}>ป่วย</span>
                  <span style={{ marginRight: '6px', flexShrink: 0 }}>เนื่องจาก</span>
                  <span style={{ flex: 1, borderBottom: '1px dotted #000', padding: '0 4px', fontWeight: isSick ? 'bold' : 'normal', minHeight: '18px' }}>
                    {isSick ? cleanReason : ''}
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center' }}>
                  <span style={{ display: 'inline-block', width: '14px', height: '14px', border: '1px solid #000', textAlign: 'center', lineHeight: '12px', fontSize: '10pt', marginRight: '6px', flexShrink: 0 }}>
                    {isPersonal ? '✓' : ''}
                  </span>
                  <span style={{ width: '64px', flexShrink: 0, whiteSpace: 'nowrap' }}>กิจส่วนตัว</span>
                  <span style={{ marginRight: '6px', flexShrink: 0 }}>เนื่องจาก</span>
                  <span style={{ flex: 1, borderBottom: '1px dotted #000', padding: '0 4px', fontWeight: isPersonal ? 'bold' : 'normal', minHeight: '18px' }}>
                    {isPersonal ? cleanReason : ''}
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center' }}>
                  <span style={{ display: 'inline-block', width: '14px', height: '14px', border: '1px solid #000', textAlign: 'center', lineHeight: '12px', fontSize: '10pt', marginRight: '6px', flexShrink: 0 }}>
                    {isMaternity ? '✓' : ''}
                  </span>
                  <span>คลอดบุตร</span>
                </div>
              </div>
            </div>

            <div style={{ marginBottom: '4px' }}>
              ตั้งแต่วันที่ <span style={{ borderBottom: '1px dotted #000', padding: '0 6px', fontWeight: 'bold' }}>{startDateThai.day}</span> 
              เดือน <span style={{ borderBottom: '1px dotted #000', padding: '0 6px', fontWeight: 'bold' }}>{startDateThai.month}</span> 
              พ.ศ. <span style={{ borderBottom: '1px dotted #000', padding: '0 6px', fontWeight: 'bold' }}>{startDateThai.year}</span> 
              ถึงวันที่ <span style={{ borderBottom: '1px dotted #000', padding: '0 6px', fontWeight: 'bold' }}>{endDateThai.day}</span> 
              เดือน <span style={{ borderBottom: '1px dotted #000', padding: '0 6px', fontWeight: 'bold' }}>{endDateThai.month}</span> 
              พ.ศ. <span style={{ borderBottom: '1px dotted #000', padding: '0 6px', fontWeight: 'bold' }}>{endDateThai.year}</span>
            </div>

            <div style={{ marginBottom: '4px' }}>
              มีกำหนด <span style={{ borderBottom: '1px dotted #000', padding: '0 8px', fontWeight: 'bold' }}>{request.days}</span> วัน 
              และข้าพเจ้าได้ลา&nbsp;
              <span style={{ display: 'inline-block', width: '14px', height: '14px', border: '1px solid #000', textAlign: 'center', lineHeight: '12px', fontSize: '10pt', verticalAlign: 'middle', marginRight: '4px' }}>
                {isLastSick ? '✓' : ''}
              </span> ป่วย&nbsp;&nbsp;&nbsp;&nbsp;
              <span style={{ display: 'inline-block', width: '14px', height: '14px', border: '1px solid #000', textAlign: 'center', lineHeight: '12px', fontSize: '10pt', verticalAlign: 'middle', marginRight: '4px' }}>
                {isLastPersonal ? '✓' : ''}
              </span> กิจส่วนตัว&nbsp;&nbsp;&nbsp;&nbsp;
              <span style={{ display: 'inline-block', width: '14px', height: '14px', border: '1px solid #000', textAlign: 'center', lineHeight: '12px', fontSize: '10pt', verticalAlign: 'middle', marginRight: '4px' }}>
                {isLastMaternity ? '✓' : ''}
              </span> คลอดบุตร
            </div>

            <div style={{ marginBottom: '4px' }}>
              ครั้งสุดท้ายตั้งแต่วันที่ <span style={{ borderBottom: '1px dotted #000', padding: '0 6px' }}>{lastStartThai.day}</span> 
              เดือน <span style={{ borderBottom: '1px dotted #000', padding: '0 6px' }}>{lastStartThai.month}</span> 
              พ.ศ. <span style={{ borderBottom: '1px dotted #000', padding: '0 6px' }}>{lastStartThai.year}</span> 
              ถึง วันที่ <span style={{ borderBottom: '1px dotted #000', padding: '0 6px' }}>{lastEndThai.day}</span> 
              เดือน <span style={{ borderBottom: '1px dotted #000', padding: '0 6px' }}>{lastEndThai.month}</span> 
              พ.ศ. <span style={{ borderBottom: '1px dotted #000', padding: '0 6px' }}>{lastEndThai.year}</span>
            </div>

            <div style={{ marginBottom: '4px' }}>
              มีกำหนด <span style={{ borderBottom: '1px dotted #000', padding: '0 8px', fontWeight: 'bold' }}>{lastLeave.days || '-'}</span> วัน 
              ในระหว่างลาจะติดต่อข้าพเจ้าได้ที่ <span style={{ borderBottom: '1px dotted #000', padding: '0 6px' }}>{request.address || '-'}</span>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '8px' }}>
              <span>หมายเลขโทรศัพท์ <span style={{ borderBottom: '1px dotted #000', minWidth: '160px', display: 'inline-block', textAlign: 'center', fontWeight: 'bold' }}>{request.phone || '-'}</span></span>
            </div>
          </div>
        )}

        {/* Requester Signature Block */}
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '12px', marginRight: '0.5cm' }}>
          <div style={{ textAlign: 'center', minWidth: '220px', lineHeight: '1.35' }}>
            <div>ลงชื่อ............................................................</div>
            <div style={{ marginTop: '2px' }}>({request.employee_name})</div>
          </div>
        </div>

        {/* Split Section: Leave Stats (Left) & Approvals (Right) */}
        {/* Kept whole: on an overlong form it moves to page 2 rather than being cut through a signature. */}
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '16px', fontSize: '11.5pt', lineHeight: '1.3', breakInside: 'avoid' }}>
          
          {/* Left Side: Stats Check & Personnel Staff Signatures */}
          <div style={{ width: '48%', display: 'flex', flexDirection: 'column' }}>
            {isVacation ? (
              /* Vacation Left Side Stats display */
              <div style={{ border: '1px solid #000', padding: '8px', borderRadius: '3px', marginBottom: '10px' }}>
                <div style={{ textAlign: 'center', fontWeight: 'bold', marginBottom: '4px', fontSize: '11.5pt' }}>สถิติการลาพักผ่อนในปีงบประมาณนี้</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', fontSize: '11pt' }}>
                  <div>- วันลาสะสม: <strong>{request.vacation_accumulated || 0}</strong> วันทำการ</div>
                  <div>- มีสิทธิลาปีนี้: <strong>{request.vacation_quota_current_year || 10}</strong> วันทำการ</div>
                  <div>- รวมเป็น: <strong>{request.vacation_quota_total || 10}</strong> วันทำการ</div>
                  <div>- ลาไปแล้ว: <strong>{request.vacation_taken || 0}</strong> วันทำการ</div>
                  <div>- ลาครั้งนี้: <strong>{request.days}</strong> วันทำการ</div>
                  <div>- คงเหลือสิทธิ์: <strong>{request.vacation_remaining || 0}</strong> วันทำการ</div>
                </div>
              </div>
            ) : isOrdination ? null : (
              /* Sick/Personal/Maternity Left Side Stats display */
              <div style={{ marginBottom: '8px' }}>
                <div style={{ fontWeight: 'bold', marginBottom: '4px', fontSize: '11.5pt' }}>สถิติการลาในปีงบประมาณนี้</div>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'center', fontSize: '10.5pt', border: '1px solid #000' }}>
                  <thead>
                    <tr>
                      <th style={{ border: '1px solid #000', padding: '3px 4px', fontSize: '10pt', fontWeight: 600 }}>ประเภทลา</th>
                      <th style={{ border: '1px solid #000', padding: '3px 2px', fontSize: '9pt', fontWeight: 600, lineHeight: '1.15' }}>ลามาแล้ว<br/>(วันทำการ)</th>
                      <th style={{ border: '1px solid #000', padding: '3px 2px', fontSize: '9pt', fontWeight: 600, lineHeight: '1.15' }}>ลาครั้งนี้<br/>(วันทำการ)</th>
                      <th style={{ border: '1px solid #000', padding: '3px 2px', fontSize: '9pt', fontWeight: 600, lineHeight: '1.15' }}>รวมเป็น<br/>(วันทำการ)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {leaveTable.map(row => (
                      <tr key={row.field}>
                        <td style={{ border: '1px solid #000', padding: '2px 4px', textAlign: 'left' }}>{row.name}</td>
                        <td style={{ border: '1px solid #000', padding: '2px' }}>{row.before || '-'}</td>
                        <td style={{ border: '1px solid #000', padding: '2px', fontWeight: row.now ? 'bold' : 'normal' }}>{row.now || '-'}</td>
                        <td style={{ border: '1px solid #000', padding: '2px', fontWeight: row.now ? 'bold' : 'normal' }}>{row.total || '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Staff Signature 1: Reviewer */}
            <div style={{ marginTop: '8px', textAlign: 'center', lineHeight: '1.25' }}>
              <div>ลงชื่อ............................................................ผู้ตรวจสอบ</div>
              <div style={{ marginTop: '2px' }}>(นายณัฐิวุฒิ พลนาคู)</div>
              <div style={{ fontSize: '10pt', color: '#000' }}>ตำแหน่ง ครูผู้ช่วย</div>
              <div style={{ marginTop: '2px', fontSize: '10pt' }}>วันที่........../........../..........</div>
            </div>

            {/* Staff Signature 2: Head of Personnel */}
            <div style={{ marginTop: '12px', textAlign: 'center', lineHeight: '1.25' }}>
              <div>ลงชื่อ............................................................หัวหน้ากลุ่มบริหารงานบุคคล</div>
              <div style={{ marginTop: '2px' }}>(นายโกสินทร์ ยังมี)</div>
              <div style={{ fontSize: '10pt', color: '#000' }}>ตำแหน่ง ครู</div>
              <div style={{ marginTop: '2px', fontSize: '10pt' }}>วันที่........../........../..........</div>
            </div>
          </div>

          {/* Right Side: Deputy Director & Director Approval */}
          <div style={{ width: '48%', display: 'flex', flexDirection: 'column' }}>
            {/* 1. Deputy Director Block */}
            <div style={{ marginBottom: '12px' }}>
              <div style={{ fontWeight: 'bold', fontSize: '11pt' }}>ความเห็นผู้บังคับบัญชา</div>
              <div style={{ fontSize: '11pt', marginTop: '1px' }}>ความคิดเห็นรองผู้อำนวยการ</div>
              <div style={{ fontSize: '10.5pt', marginTop: '3px' }}>ความเห็นเพิ่มเติม......................................................................</div>
              <div style={{ fontSize: '10.5pt', marginTop: '2px' }}>......................................................................................................</div>
              <div style={{ marginTop: '8px', textAlign: 'center', lineHeight: '1.25' }}>
                <div>(ลงชื่อ)................................................................................</div>
                <div style={{ marginTop: '2px' }}>(นายชัยธวัช สาทถาพร)</div>
                <div style={{ fontSize: '9.5pt' }}>รองผู้อำนวยการศูนย์การศึกษาพิเศษประจำจังหวัดปทุมธานี</div>
                <div style={{ marginTop: '2px', fontSize: '9.5pt' }}>วันที่........../........../..........</div>
              </div>
            </div>

            {/* 2. Director Order Block */}
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '16px', fontWeight: 'bold', fontSize: '11pt' }}>
                <span>คำสั่ง</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                  <span style={{ display: 'inline-block', width: '14px', height: '14px', border: '1px solid #000', textAlign: 'center', lineHeight: '12px', fontSize: '10pt' }}>
                    {request.status === 'approved' ? '✓' : ''}
                  </span>
                  <span>อนุญาต</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                  <span style={{ display: 'inline-block', width: '14px', height: '14px', border: '1px solid #000', textAlign: 'center', lineHeight: '12px', fontSize: '10pt' }}>
                    {request.status === 'rejected' ? '✓' : ''}
                  </span>
                  <span>ไม่อนุญาต</span>
                </div>
              </div>
              <div style={{ fontSize: '10.5pt', marginTop: '4px' }}>
                ความเห็นเพิ่มเติม {cleanComment ? <span style={{ fontWeight: 'bold' }}>{cleanComment}</span> : '......................................................................'}
              </div>
              <div style={{ fontSize: '10.5pt', marginTop: '2px' }}>
                ......................................................................................................
              </div>
              <div style={{ marginTop: '8px', textAlign: 'center', lineHeight: '1.25' }}>
                {signatureImg ? (
                  <div style={{ marginBottom: '2px' }}>
                    <img src={signatureImg} alt="ลายเซ็นผู้อำนวยการ" style={{ maxHeight: '42px', margin: '0 auto', display: 'block', objectFit: 'contain' }} />
                  </div>
                ) : (
                  <div>(ลงชื่อ)................................................................................</div>
                )}
                <div style={{ marginTop: '2px' }}>(นางสาวภัทรภร หมื่นมะเริง)</div>
                <div style={{ fontSize: '9.5pt' }}>ผู้อำนวยการศูนย์การศึกษาพิเศษประจำจังหวัดปทุมธานี</div>
                <div style={{ marginTop: '2px', fontSize: '9.5pt' }}>
                  {signedAt ? (
                    `วันที่ ${signedDateThai.day} เดือน ${signedDateThai.month} พ.ศ. ${signedDateThai.year}`
                  ) : (
                    'วันที่........../........../..........'
                  )}
                </div>
              </div>
            </div>
          </div>

        </div>


        {/* Attachment Preview Section */}
        {attachmentUrl && (
          <div className="mobile-preview-attachment" style={{ marginTop: '24px', borderTop: '1px solid #ccc', paddingTop: '16px', pageBreakBefore: 'always', breakBefore: 'page' }}>
            <div style={{ fontWeight: 'bold', fontSize: '13pt', marginBottom: '10px' }}>
              📎 เอกสารแนบ (ใบรับรองแพทย์ / หลักฐานประกอบ)
            </div>
            {isImageAttachment ? (
              <div style={{ textAlign: 'center' }}>
                <img
                  src={attachmentUrl}
                  alt="เอกสารแนบ"
                  style={{
                    maxWidth: '100%',
                    maxHeight: '400px',
                    objectFit: 'contain',
                    border: '1px solid #ddd',
                    borderRadius: '6px',
                    display: 'block',
                    margin: '0 auto'
                  }}
                />
              </div>
            ) : isPdfAttachment ? (
              <div style={{ padding: '12px', background: '#f5f5f5', borderRadius: '6px', display: 'flex', alignItems: 'center', gap: '10px' }}>
                <span style={{ fontSize: '2rem' }}>📄</span>
                <div>
                  <div style={{ fontWeight: 600, fontSize: '11.5pt' }}>ไฟล์ PDF แนบมาด้วย</div>
                  <a
                    href={attachmentUrl}
                    download="เอกสารแนบ.pdf"
                    style={{ color: '#2563eb', fontSize: '10.5pt', textDecoration: 'underline' }}
                    className="no-print"
                  >
                    คลิกเพื่อดาวน์โหลดไฟล์ PDF
                  </a>
                </div>
              </div>
            ) : (
              <div style={{ padding: '10px', background: '#f5f5f5', borderRadius: '6px', fontSize: '11pt', color: '#555' }}>
                📁 ชื่อไฟล์: {attachmentUrl.replace('file://', '')}
              </div>
            )}
          </div>
        )}

      </div>
      </div>

      {/* Printing Styles Injection */}
      <style dangerouslySetInnerHTML={{ __html: `
        @media print {
          body {
            background: #fff !important;
            color: #000 !important;
          }
          body * {
            visibility: hidden;
          }
          #print-area, #print-area * {
            visibility: visible;
          }
          #print-area {
            position: absolute;
            left: 0;
            top: 0;
            margin: 0 !important;
            padding: 1.0cm 1.0cm 1.0cm 1.0cm !important;
            width: 100% !important;
            box-shadow: none !important;
          }
          .no-print {
            display: none !important;
          }
        }
        .print-modal-overlay {
          position: fixed;
          top: 0;
          left: 0;
          right: 0;
          bottom: 0;
          background: rgba(0, 0, 0, 0.7);
          z-index: 999;
          overflow-y: auto;
          display: flex;
          justify-content: center;
          align-items: flex-start;
          padding: 40px 10px;
        }
        .printable-document {
          box-sizing: border-box;
        }
        .printable-document-frame {
          width: 210mm;
          margin: 20px auto;
        }
        .attachment-viewer {
          position: fixed;
          inset: 0;
          z-index: 2147483200;
          background: rgba(0, 0, 0, 0.86);
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 16px;
        }
        .attachment-viewer-panel {
          width: min(960px, 100%);
          max-height: calc(100dvh - 32px);
          background: #fff;
          color: #111;
          border-radius: 12px;
          overflow: hidden;
          display: flex;
          flex-direction: column;
          box-shadow: 0 16px 50px rgba(0, 0, 0, 0.45);
        }
        .attachment-viewer-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          padding: 10px 12px;
          background: #111827;
          color: #fff;
          font-weight: 800;
        }
        .attachment-viewer-header button {
          border: 0;
          border-radius: 8px;
          background: #ef4444;
          color: #fff;
          padding: 8px 12px;
          font-weight: 800;
          cursor: pointer;
        }
        .attachment-viewer-image {
          width: 100%;
          max-height: calc(100dvh - 92px);
          object-fit: contain;
          background: #f8fafc;
        }
        .attachment-viewer-file {
          min-height: 220px;
          padding: 24px;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 12px;
          text-align: center;
          color: #111;
        }
        .attachment-viewer-file a {
          color: #2563eb;
          font-weight: 800;
        }
        @media (max-width: 768px) {
          .print-modal-overlay {
            display: block;
            position: fixed !important;
            inset: 0 !important;
            width: 100vw !important;
            height: 100dvh !important;
            padding: 12px;
            overflow: hidden;
            -webkit-overflow-scrolling: touch;
            z-index: 2147483000 !important;
          }
          .print-modal-actions {
            position: sticky !important;
            top: 8px !important;
            right: auto !important;
            left: auto !important;
            width: calc(100vw - 16px);
            max-width: 100%;
            margin: 0 auto 8px auto;
            padding: 8px !important;
            display: grid !important;
            grid-template-columns: repeat(2, minmax(0, 1fr));
            gap: 8px !important;
            border-radius: 10px !important;
          }
          .print-modal-actions span {
            grid-column: 1 / -1;
            font-size: 0.72rem !important;
            line-height: 1.2 !important;
          }
          .print-modal-actions button {
            width: 100%;
            min-height: 38px;
            padding: 6px 8px !important;
            white-space: normal;
            line-height: 1.15;
          }
          .attachment-viewer {
            padding: 8px;
          }
          .attachment-viewer-panel {
            width: calc(100vw - 16px);
            max-height: calc(100dvh - 16px);
            border-radius: 10px;
          }
          .attachment-viewer-image {
            max-height: calc(100dvh - 74px);
          }
          #print-area.printable-document {
            width: 794px !important;
            max-width: none !important;
            min-height: 1123px !important;
            height: 1123px !important;
            margin: 0 !important;
            padding: 46px 44px 34px 44px !important;
            font-size: 15pt !important;
            line-height: 1.22 !important;
            transform: scale(var(--mobile-preview-scale));
            transform-origin: top left;
            background: #fff !important;
            color: #000 !important;
            color-scheme: light !important;
            overflow: hidden !important;
            overflow-wrap: anywhere;
            word-break: normal;
            box-shadow: 0 4px 18px rgba(0, 0, 0, 0.22) !important;
          }
          .printable-document-frame {
            width: var(--mobile-preview-width);
            max-width: var(--mobile-preview-width);
            height: var(--mobile-preview-height);
            max-height: var(--mobile-preview-height);
            margin: 0 auto;
            overflow: visible;
            position: relative;
            left: 0;
          }
          #print-area *,
          #print-area table,
          #print-area tr,
          #print-area th,
          #print-area td {
            color-scheme: light !important;
          }
          #print-area [style*="font-size: 20pt"] {
            font-size: 18pt !important;
            margin-bottom: 10px !important;
          }
          #print-area [style*="font-size: 16pt"],
          #print-area [style*="font-size: 14pt"],
          #print-area [style*="font-size: 13pt"] {
            font-size: 14pt !important;
          }
          #print-area [style*="marginBottom: '20px'"],
          #print-area [style*="margin-bottom: 20px"] {
            margin-bottom: 10px !important;
          }
          #print-area [style*="display: flex"] {
            flex-wrap: nowrap;
          }
          #print-area table {
            page-break-inside: avoid;
            table-layout: auto;
            width: 100% !important;
          }
          #print-area th,
          #print-area td {
            overflow-wrap: anywhere;
            word-break: normal;
          }
          #print-area img {
            max-width: 100% !important;
            max-height: 260px !important;
            object-fit: contain !important;
          }
          .mobile-preview-attachment {
            display: none !important;
          }
        }
      `}} />
    </div>
  );

  if (typeof document === 'undefined' || !mounted) return null;
  return createPortal(previewModal, document.body);
};

export default PrintableLeavePdf;
