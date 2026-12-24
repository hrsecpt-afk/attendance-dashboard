// ============================================================================
// The director's hand-drawn signature on a leave or duty decision
// ----------------------------------------------------------------------------
// One record per request in app_state (`leave_signature:<id>`, and
// `duty_signature:<id>` for trips out of the workplace), loaded only
// when that request's form is opened. Not in leave_requests.director_comment:
// that column is downloaded for every request by the list (200 rows), the
// notification bell (every minute, in every open tab) and MyDashboard, and the
// bell prints it as text - a ~10 KB image there would multiply egress and show
// up as base64.
// ============================================================================

const PNG_DATA_URL = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;

export const signatureStateKey = (requestId) => `leave_signature:${requestId}`;
export const dutySignatureKey = (requestId) => `duty_signature:${requestId}`;

// Bounding box of the ink on a canvas (RGBA pixels), or null for an empty pad.
export const findInkBounds = (rgba, width, height, alphaThreshold = 10) => {
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (rgba[(y * width + x) * 4 + 3] > alphaThreshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
};

export const buildSignatureRecord = ({ image, status, signerName, signedAt }) => {
  if (!PNG_DATA_URL.test(String(image || ''))) throw new Error('signature must be a PNG data URL');
  return JSON.stringify({ image, status, signerName: signerName || '', signedAt });
};

// The image goes into an <img src>, so anything but a PNG data URL is refused.
export const parseSignatureRecord = (raw) => {
  try {
    const value = raw ? JSON.parse(raw) : null;
    if (!value || !PNG_DATA_URL.test(String(value.image || ''))) return null;
    return {
      image: value.image,
      status: value.status,
      signerName: value.signerName || '',
      signedAt: value.signedAt,
    };
  } catch {
    return null;
  }
};
