// The request form stores the requester's email and an approval code inside
// the reason as [EMAIL:…] [TOKEN:…]; neither is meant for people to read.
export const cleanLeaveReason = (reason) => String(reason ?? '')
  .replace(/\[EMAIL:.*?\]/g, '')
  .replace(/\[TOKEN:.*?\]/g, '')
  .replace(/\s+/g, ' ')
  .trim();
