// Opening one leave request straight from the Telegram button
// (…?view=leave&request=<id>).

export const readRequestIdFromSearch = (search) => {
  try {
    return new URLSearchParams(search || '').get('request') || null;
  } catch {
    return null;
  }
};

export const searchWithoutRequest = (search) => {
  const params = new URLSearchParams(search || '');
  params.delete('request');
  const rest = params.toString();
  return rest ? `?${rest}` : '';
};

// state: 'none' (no link), 'waiting' (requests not loaded yet), 'show',
// 'decided' (no longer pending, so not in a pending-only list), 'missing'.
export const resolveRequestFocus = (requests, requestId, { onlyPending }) => {
  if (!requestId) return { state: 'none', request: null };
  if (!requests || requests.length === 0) return { state: 'waiting', request: null };
  const request = requests.find(r => String(r.id) === String(requestId));
  if (!request) return { state: 'missing', request: null };
  if (onlyPending && request.status !== 'pending') return { state: 'decided', request };
  return { state: 'show', request };
};
