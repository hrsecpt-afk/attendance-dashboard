import { cleanLeaveReason } from './leaveReason.js';
import { leaveUnit } from './leaveTypes.js';

// Telegram notifications for the online leave system.
//
// Messages use parse_mode HTML, where a stray "<" or "&" in user-typed text
// makes Telegram reject the whole message - so every value is escaped. New
// requests carry a button that opens that request on the public site, instead
// of a bare link to whichever site the requester happened to be using.

export const escapeTelegramHtml = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;');

export const leaveRequestLink = (appUrl, requestId) => (
  requestId != null && requestId !== ''
    ? `${appUrl}?view=leave&request=${encodeURIComponent(String(requestId))}`
    : `${appUrl}?view=leave`
);

export const buildNewLeaveRequestMessage = (req, { appUrl, formatDate }) => {
  const e = escapeTelegramHtml;
  const link = leaveRequestLink(appUrl, req.id);
  const text =
    `📬 <b>คำขออนุญาตลาออนไลน์ใหม่ — รออนุมัติ</b>\n` +
    `👤 <b>ผู้ขอลา:</b> ${e(req.employee_name)}\n` +
    `💼 <b>ตำแหน่ง:</b> ${e(req.position)}\n` +
    `📝 <b>ประเภท:</b> ${e(req.leave_type)}\n` +
    `📅 <b>วันที่ลา:</b> ${e(formatDate(req.start_date))} ถึง ${e(formatDate(req.end_date))}\n` +
    `⏱️ <b>รวม:</b> ${e(req.days)} ${leaveUnit(req.leave_type)}\n` +
    `📌 <b>เหตุผล:</b> ${e(cleanLeaveReason(req.reason) || '-')}\n` +
    `📞 <b>เบอร์ติดต่อ:</b> ${e(req.phone || '-')}\n\n` +
    `👇 กดปุ่มด้านล่างเพื่อเปิดคำขอนี้และพิจารณาอนุมัติ`;
  return {
    text,
    reply_markup: { inline_keyboard: [[{ text: '📝 เปิดคำขอนี้เพื่ออนุมัติ', url: link }]] },
  };
};

export const buildLeaveStatusMessage = (req, { appUrl, formatDate }) => {
  const e = escapeTelegramHtml;
  const statusText = req.status === 'approved' ? '✅ อนุมัติแล้ว' : '❌ ไม่อนุมัติ';
  const text =
    `🔔 <b>อัปเดตสถานะใบลาออนไลน์</b>\n` +
    `👤 <b>บุคลากร:</b> ${e(req.employee_name)}\n` +
    `📝 <b>ประเภท:</b> ${e(req.leave_type)}\n` +
    `📅 <b>วันที่:</b> ${e(formatDate(req.start_date))} ถึง ${e(formatDate(req.end_date))}\n` +
    `📊 <b>สถานะ:</b> ${statusText}\n` +
    `💬 <b>หมายเหตุ ผอ.:</b> ${e(req.director_comment || '-')}`;
  return {
    text,
    reply_markup: { inline_keyboard: [[{ text: '🔗 เข้าระบบลาออนไลน์', url: leaveRequestLink(appUrl, null) }]] },
  };
};
