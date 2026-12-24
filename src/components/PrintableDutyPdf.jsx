import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { getAppState } from '../utils/appState.js';
import { dutySignatureKey, parseSignatureRecord } from '../utils/leaveSignature.js';
import { FORM_FONT_FAMILY } from '../utils/formPdf.js';

const PrintableDutyPdf = ({ request, onClose }) => {
  // The director's signature, shown only for the decision it was made for. A
  // trip marked as completed afterwards is still an approved one.
  const decision = request.status === 'completed' ? 'approved' : request.status;
  const [signature, setSignature] = useState(null);
  useEffect(() => {
    if (decision !== 'approved' && decision !== 'rejected') return undefined;
    let current = true;
    getAppState(dutySignatureKey(request.id)).then(raw => {
      const record = parseSignatureRecord(raw);
      if (current && record?.status === decision) setSignature(record);
    });
    return () => { current = false; };
  }, [request.id, decision]);

  const formatDateThai = (dateStr) => {
    if (!dateStr) return '';
    try {
      const date = new Date(dateStr);
      if (isNaN(date.getTime())) return dateStr;
      const months = [
        "มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน",
        "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"
      ];
      return `${date.getDate()} ${months[date.getMonth()]} พ.ศ. ${date.getFullYear() + 543}`;
    } catch (e) {
      return dateStr;
    }
  };

  // Rendered into <body>: inside the page, an animated (transformed) parent
  // turns position:fixed into "fixed to that parent", and the form was cut off
  // above the signatures.
  return createPortal(
    <div className="print-modal-overlay">
      <div className="print-modal-actions no-print" style={{
        position: 'fixed',
        top: '20px',
        right: '20px',
        zIndex: 9999,
        display: 'flex',
        gap: '10px',
        background: 'rgba(0,0,0,0.85)',
        padding: '12px 18px',
        borderRadius: '12px',
        boxShadow: '0 4px 20px rgba(0,0,0,0.5)',
        alignItems: 'center'
      }}>
        <span style={{ color: '#fff', fontSize: '0.85rem', fontWeight: 600 }}>👁️ ตัวอย่างใบขอออกนอกสถานศึกษา</span>
        <button onClick={() => window.print()} style={{ padding: '8px 16px', background: '#10b981', border: 'none', color: '#fff', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold', fontSize: '0.8rem' }}>🖨️ สั่งพิมพ์เอกสาร</button>
        <button onClick={onClose} style={{ padding: '8px 16px', background: '#ef4444', border: 'none', color: '#fff', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold', fontSize: '0.8rem' }}>✕ ปิดตัวอย่าง</button>
      </div>

      <div id="print-area" className="printable-document" style={{
        background: '#fff',
        color: '#000',
        padding: '2.5cm 2.0cm 2.0cm 2.5cm',
        width: '210mm',
        minHeight: '297mm',
        margin: '20px auto',
        fontFamily: FORM_FONT_FAMILY,
        fontSize: '16pt',
        lineHeight: '1.3',
        boxShadow: '0 0 10px rgba(0,0,0,0.15)',
        position: 'relative'
      }}>
        
        {/* Header Section */}
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '20px' }}>
          <div><strong>เลขที่เอกสาร:</strong> {request.id || 'REQ-DRAFT'}</div>
          <div style={{ textAlign: 'right' }}>
            <div>เขียนที่ {request.location || 'ศูนย์การศึกษาพิเศษประจำจังหวัด'}</div>
            <div>วันที่ {formatDateThai(request.created_at)}</div>
          </div>
        </div>

        <div style={{ marginBottom: '15px' }}>
          <strong>เรื่อง</strong> ขออนุญาตออกนอกสถานที่ราชการ
        </div>
        
        <div style={{ marginBottom: '20px' }}>
          <strong>เรียน</strong> ผู้อำนวยการศูนย์การศึกษาพิเศษประจำจังหวัด
        </div>

        {/* Body Section */}
        <div style={{ textIndent: '1.5cm', textAlign: 'justify', marginBottom: '15px' }}>
          ข้าพเจ้า <strong>{request.employee_name}</strong> ตำแหน่ง <strong>{request.position || 'พนักงาน'}</strong>
          {request.department ? <span> สังกัด<strong> {request.department}</strong></span> : null}
          {' '}ปฏิบัติงาน ณ <strong>{request.location || 'ศูนย์การศึกษาพิเศษฯ'}</strong>
          มีความประสงค์ขออนุญาตออกนอกสถานที่ราชการเพื่อเดินทางไปปฏิบัติงานประเภท <strong>{request.duty_type}</strong>
          ณ <strong>{request.destination || '-'}</strong> จังหวัด <strong>{request.province || '-'}</strong>
        </div>

        <div style={{ textIndent: '1.5cm', textAlign: 'justify', marginBottom: '15px' }}>
          วัตถุประสงค์เพื่อ <strong>{request.objective || '-'}</strong>
          ในวันที่ <strong>{formatDateThai(request.duty_date)}</strong>
          ตั้งแต่เวลา <strong>{request.time_out || '00:00'} น.</strong> ถึงเวลาประมาณ <strong>{request.time_in || '00:00'} น.</strong>
          คิดเป็นระยะเวลาประมาณ <strong>{request.hours} ชั่วโมง</strong>
        </div>

        {request.companions && (
          <div style={{ textIndent: '1.5cm', marginBottom: '12px' }}>
            ผู้ร่วมเดินทาง: <strong>{request.companions}</strong>
          </div>
        )}

        <div style={{ textIndent: '1.5cm', marginBottom: '30px' }}>
          ระหว่างออกปฏิบัติงานนอกสถานที่ราชการนี้ สามารถติดต่อได้ที่โทรศัพท์ <strong>{request.phone || '-'}</strong>
          {request.email && request.email !== '-' ? <span> อีเมล <strong>{request.email}</strong></span> : null}
        </div>

        {/* Requester Signature Block */}
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '40px', marginRight: '1cm' }}>
          <div style={{ textAlign: 'center', width: '250px' }}>
            <div style={{ marginBottom: '30px' }}>ขอแสดงความนับถือ</div>
            <div>(ลงชื่อ)............................................................ ผู้ขออนุญาต</div>
            <div style={{ marginTop: '5px' }}>({request.employee_name})</div>
          </div>
        </div>

        <hr style={{ border: '0.5px solid #000', margin: '25px 0' }} />

        {/* Split Section: Checklist (Left) & Director Decision (Right) */}
        <div style={{ display: 'flex', width: '100%', gap: '40px', fontSize: '14pt' }}>
          
          {/* Left Side: Stats/Check info */}
          <div style={{ width: '45%', border: '1px solid #000', padding: '12px', borderRadius: '4px' }}>
            <div style={{ textAlign: 'center', fontWeight: 'bold', marginBottom: '8px' }}>ข้อมูลประกอบการยื่นขอ</div>
            <div style={{ fontSize: '13pt', lineHeight: '1.5' }}>
              • ประเภทภารกิจ: {request.duty_type}<br />
              • กลุ่มงาน/ฝ่าย: {request.department || '-'}<br />
              • วันที่เดินทาง: {formatDateThai(request.duty_date)}<br />
              • เวลาออก - เวลากลับ: {request.time_out} – {request.time_in} น.<br />
              • รวมเวลานอกพื้นที่: {request.hours} ชั่วโมง
              {request.companions ? <span><br />• ผู้ร่วมเดินทาง: {request.companions}</span> : null}
            </div>
            <div style={{ marginTop: '25px', textAlign: 'center' }}>
              <div>(ลงชื่อ)...................................................... ผู้ตรวจ</div>
              <div style={{ fontSize: '11pt', color: '#555', marginTop: '4px' }}>เจ้าหน้าที่ธุรการ / งานบุคคล</div>
            </div>
          </div>

          {/* Right Side: Director Approval */}
          <div style={{ width: '55%', border: '1px solid #000', padding: '12px', borderRadius: '4px' }}>
            <div style={{ fontWeight: 'bold', marginBottom: '8px' }}>คำพิจารณาของผู้อำนวยการ</div>
            
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '15px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ border: '1px solid #000', width: '14px', height: '14px', display: 'inline-block', textAlign: 'center', lineHeight: '10px' }}>
                  {decision === 'approved' ? '✓' : ''}
                </span>
                <span>อนุญาต</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ border: '1px solid #000', width: '14px', height: '14px', display: 'inline-block', textAlign: 'center', lineHeight: '10px' }}>
                  {decision === 'rejected' ? '✓' : ''}
                </span>
                <span>ไม่อนุญาต เนื่องจาก..............................................</span>
              </div>
            </div>

            {request.director_comment && (
              <div style={{ marginBottom: '15px', padding: '5px', background: '#f5f5f5', borderRadius: '4px', fontStyle: 'italic', fontSize: '12pt' }}>
                หมายเหตุ: {request.director_comment}
              </div>
            )}

            <div style={{ marginTop: '30px', textAlign: 'center' }}>
              {signature
                ? <img src={signature.image} alt="ลายเซ็นผู้อำนวยการ" style={{ maxHeight: '55px', maxWidth: '100%', margin: '0 auto', display: 'block', objectFit: 'contain' }} />
                : <div>(ลงชื่อ).............................................................</div>}
              <div style={{ marginTop: '5px' }}>ผู้อำนวยการศูนย์การศึกษาพิเศษประจำจังหวัด</div>
              <div style={{ marginTop: '4px' }}>{signature?.signedAt ? `วันที่ ${formatDateThai(signature.signedAt)}` : 'วันที่......./.............../.......'}</div>
            </div>
          </div>

        </div>

        {/* QR Code Section */}
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '20px' }}>
          <div style={{ textAlign: 'center' }}>
            <img 
              src={`https://api.qrserver.com/v1/create-qr-code/?size=100x100&data=${encodeURIComponent(window.location.origin + '?verify_duty=' + request.id)}`} 
              alt="QR Code" 
              style={{ width: '70px', height: '70px', padding: '2px', border: '1px solid #000', borderRadius: '4px' }} 
            />
            <div style={{ fontSize: '10pt', marginTop: '4px' }}>สแกนเพื่อตรวจสอบ</div>
            <div style={{ fontSize: '9pt', color: '#666' }}>Ref: {request.id?.toString().substring(0, 8)}</div>
          </div>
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
            padding: 1.5cm 1.5cm 1.5cm 1.5cm !important;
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
        @media (max-width: 768px) {
          .print-modal-overlay {
            display: block;
            padding: 12px;
            overflow-x: hidden;
            -webkit-overflow-scrolling: touch;
          }
          .print-modal-actions {
            position: sticky !important;
            top: 8px !important;
            right: auto !important;
            left: auto !important;
            width: calc(100vw - 24px);
            max-width: 100%;
            margin: 0 auto 12px auto;
            padding: 10px !important;
            display: grid !important;
            grid-template-columns: 1fr 1fr;
            gap: 8px !important;
            border-radius: 10px !important;
          }
          .print-modal-actions span {
            grid-column: 1 / -1;
            font-size: 0.78rem !important;
            line-height: 1.35 !important;
          }
          .print-modal-actions button {
            width: 100%;
            min-height: 44px;
            padding: 8px 10px !important;
            white-space: normal;
            line-height: 1.25;
          }
          #print-area.printable-document {
            width: 100% !important;
            min-height: auto !important;
            margin: 0 auto 20px auto !important;
            padding: 18px 14px !important;
            font-size: 12.5pt !important;
            line-height: 1.55 !important;
            overflow-wrap: anywhere;
            word-break: normal;
            box-shadow: 0 4px 18px rgba(0, 0, 0, 0.22) !important;
          }
          #print-area [style*="display: flex"] {
            flex-wrap: wrap;
          }
          #print-area [style*="width: 250px"],
          #print-area [style*="width: 45%"],
          #print-area [style*="width: 55%"] {
            width: 100% !important;
          }
          #print-area [style*="min-width"] {
            min-width: 0 !important;
            max-width: 100%;
          }
          #print-area [style*="text-indent"] {
            text-indent: 0 !important;
          }
          #print-area img {
            max-width: 100%;
            height: auto;
          }
        }
      `}} />
    </div>,
    document.body
  );
};

export default PrintableDutyPdf;
