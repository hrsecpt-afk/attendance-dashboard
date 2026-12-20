// Emailing the approved, signed leave form to the person who asked for it.
//
// The sending happens in a small Google Apps Script web app (see
// scripts/apps-script/send-approved-leave.gs), because a static site cannot
// send email. The browser only hands over the PDF; the script looks the
// request up itself and sends it only if it is approved, to the email stored
// with it.

// The request form keeps the requester's email inside the reason, as
// [EMAIL:…]. Read it from there.
export const extractApplicantEmail = (reason) => {
  const match = String(reason ?? '').match(/\[EMAIL:(.*?)\]/);
  const email = match ? match[1].trim() : '';
  return isValidEmail(email) ? email : null;
};

export const isValidEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(value ?? '').trim());

// Returns { ok, sentTo } or { ok: false, error }; never throws.
// error: 'not_configured' | 'network' | whatever the script reports
// ('not_approved', 'no_email', 'send_limit', …).
export const sendApprovedLeaveEmail = async ({ scriptUrl, requestId, filename, pdfDataUri, fetchImpl = fetch }) => {
  if (!scriptUrl) return { ok: false, error: 'not_configured' };
  const pdfBase64 = String(pdfDataUri || '').replace(/^data:[^,]*,/, '');
  try {
    const res = await fetchImpl(scriptUrl, {
      method: 'POST',
      // text/plain keeps this a "simple" request: Apps Script cannot answer a
      // CORS preflight, which application/json would trigger.
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ requestId, filename, pdfBase64 }),
    });
    const data = await res.json().catch(() => null);
    if (!data) return { ok: false, error: `bad_response_${res.status}` };
    return data.ok ? { ok: true, sentTo: data.sentTo } : { ok: false, error: data.error || 'failed' };
  } catch {
    return { ok: false, error: 'network' };
  }
};
