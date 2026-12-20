/**
 * ส่งใบลาที่ผู้อำนวยการอนุมัติแล้ว (PDF ที่มีลายมือชื่อ) ไปที่อีเมลของผู้ขอลา
 * Google Apps Script web app — วิธีติดตั้ง: docs/email-setup.md
 *
 * เว็บเป็นไฟล์ static ส่งอีเมลเองไม่ได้ สคริปต์นี้จึงทำหน้าที่ส่งแทน โดยรันในบัญชี
 * Google ที่กด Deploy (บัญชีนั้นคือผู้ส่ง)
 *
 * ความปลอดภัย: เบราว์เซอร์ส่งมาแค่รหัสใบลาและไฟล์ PDF สคริปต์จะไปอ่านใบลาจาก
 * Supabase เอง ส่งเฉพาะใบที่ "อนุมัติแล้ว" และส่งไปที่อีเมลที่บันทึกไว้กับใบลานั้น
 * เท่านั้น ใบหนึ่งส่งได้ไม่เกิน MAX_SENDS ครั้ง
 *
 * Script Properties ที่ต้องตั้ง (Project Settings → Script properties):
 *   SUPABASE_URL  เช่น https://xxxx.supabase.co  (โปรเจคที่มีตาราง leave_requests)
 *   SUPABASE_KEY  publishable key ของโปรเจคเดียวกัน
 */

var MAX_SENDS = 3;

// ── Decision (pure: no Google services; also run by tests/approvedLeaveEmail.test.mjs) ──
function planApprovedLeaveEmail(request, sentCount) {
  if (!request) return { send: false, error: 'not_found' };
  if (request.status !== 'approved') return { send: false, error: 'not_approved' };
  var match = String(request.reason || '').match(/\[EMAIL:(.*?)\]/);
  var email = match ? match[1].trim() : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return { send: false, error: 'no_email' };
  if ((sentCount || 0) >= MAX_SENDS) return { send: false, error: 'send_limit' };
  return { send: true, to: email };
}

function maskEmail_(email) {
  var parts = String(email).split('@');
  return parts[0].charAt(0) + '***@' + parts[1];
}

function reply_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function fetchRequest_(requestId) {
  var props = PropertiesService.getScriptProperties();
  var url = props.getProperty('SUPABASE_URL');
  var key = props.getProperty('SUPABASE_KEY');
  if (!url || !key) throw new Error('SUPABASE_URL / SUPABASE_KEY not set');
  var res = UrlFetchApp.fetch(
    url + '/rest/v1/leave_requests?id=eq.' + encodeURIComponent(requestId) +
      '&select=id,employee_name,leave_type,start_date,end_date,days,status,reason&limit=1',
    { headers: { apikey: key, Authorization: 'Bearer ' + key }, muteHttpExceptions: true }
  );
  if (res.getResponseCode() !== 200) throw new Error('Supabase HTTP ' + res.getResponseCode());
  var rows = JSON.parse(res.getContentText());
  return rows.length ? rows[0] : null;
}

function thaiDate_(iso) {
  var months = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  var p = String(iso || '').split('-');
  if (p.length < 3) return String(iso || '');
  return Number(p[2]) + ' ' + months[Number(p[1]) - 1] + ' ' + (Number(p[0]) + 543);
}

function escapeHtml_(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// ── Web app entry point ──
function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var requestId = String(body.requestId || '');
    var pdfBase64 = String(body.pdfBase64 || '');
    if (!requestId || !pdfBase64) return reply_({ ok: false, error: 'bad_request' });

    var props = PropertiesService.getScriptProperties();
    var sentKey = 'sent_' + requestId;
    var sentCount = Number(props.getProperty(sentKey) || 0);
    var request = fetchRequest_(requestId);
    var plan = planApprovedLeaveEmail(request, sentCount);
    if (!plan.send) return reply_({ ok: false, error: plan.error });

    var pdf = Utilities.newBlob(Utilities.base64Decode(pdfBase64), 'application/pdf',
      String(body.filename || ('ใบลา_' + requestId + '.pdf')));
    var dates = thaiDate_(request.start_date) + (request.end_date && request.end_date !== request.start_date ? ' – ' + thaiDate_(request.end_date) : '');
    MailApp.sendEmail({
      to: plan.to,
      subject: 'ใบลาได้รับการอนุมัติแล้ว: ' + request.leave_type + ' (' + dates + ')',
      htmlBody:
        '<p>เรียน ' + escapeHtml_(request.employee_name) + '</p>' +
        '<p>ใบลา <b>' + escapeHtml_(request.leave_type) + '</b> วันที่ ' + escapeHtml_(dates) +
        ' (' + escapeHtml_(request.days) + ' วันทำการ) <b>ได้รับการอนุมัติจากผู้อำนวยการแล้ว</b></p>' +
        '<p>แนบใบลาที่ลงนามแล้วมากับอีเมลนี้ (ไฟล์ PDF)</p>' +
        '<p style="color:#888;font-size:12px">อีเมลนี้ส่งอัตโนมัติจากระบบลาออนไลน์ กรุณาอย่าตอบกลับ</p>',
      name: 'ระบบลาออนไลน์',
      attachments: [pdf],
    });
    props.setProperty(sentKey, String(sentCount + 1));
    return reply_({ ok: true, sentTo: maskEmail_(plan.to) });
  } catch (err) {
    console.error(err);
    return reply_({ ok: false, error: 'script_error' });
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}
