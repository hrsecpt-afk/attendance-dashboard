// The request form stores more than the reason in the reason column, because
// the scan project's table has no columns for it: the requester's email, an
// approval code and the previous leave, as [EMAIL:…] [TOKEN:…] [LAST:…].
// None of it is meant for people to read.
export const cleanLeaveReason = (reason) => String(reason ?? '')
  .replace(/\[(EMAIL|TOKEN|LAST):.*?\]/g, '')
  .replace(/\s+/g, ' ')
  .trim();

// `last`: { type, start, end, days }; '' when there was no previous leave.
export const lastLeaveTag = (last) => (last?.type
  ? `[LAST:${[last.type, last.start, last.end, last.days].map((v) => String(v ?? '').replace(/[|\]]/g, '')).join('|')}]`
  : '');

// The previous leave of a request, from its own fields (the form preview) or
// from the reason (stored rows).
export const lastLeaveOf = (request) => {
  if (request?.last_leave_type) {
    return { type: request.last_leave_type, start: request.last_leave_start_date, end: request.last_leave_end_date, days: request.last_leave_days };
  }
  const found = /\[LAST:(.*?)\]/.exec(String(request?.reason ?? ''));
  if (!found) return { type: null, start: null, end: null, days: null };
  const [type, start, end, days] = found[1].split('|');
  return { type, start: start || null, end: end || null, days: days ? Number(days) : null };
};
