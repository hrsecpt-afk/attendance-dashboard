// ============================================================================
// Where the logged-in user is kept between page loads
// ----------------------------------------------------------------------------
// Normally only for this tab (sessionStorage). With "จดจำการเข้าสู่ระบบบน
// เครื่องนี้" it is also kept in localStorage, so a link opened from Telegram -
// whose in-app browser starts a new tab every time - lands already logged in.
// The password is never stored, either way.
// ============================================================================

export const SESSION_KEY = 'attendance_current_session';

const withoutPassword = (user) => {
  if (!user) return null;
  const { password: _password, ...rest } = user;
  return rest;
};

const parse = (raw) => {
  try {
    const value = raw ? JSON.parse(raw) : null;
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
};

const write = (storage, value) => {
  try { storage.setItem(SESSION_KEY, value); } catch { /* storage full or blocked */ }
};
const remove = (storage) => {
  try { storage.removeItem(SESSION_KEY); } catch { /* blocked */ }
};

export const isSessionRemembered = () => {
  try { return localStorage.getItem(SESSION_KEY) != null; } catch { return false; }
};

export const saveSession = (user, { remember = false } = {}) => {
  const value = JSON.stringify(withoutPassword(user));
  write(sessionStorage, value);
  if (remember) write(localStorage, value);
  else remove(localStorage);
};

// Refresh the stored user (after a profile change) without changing whether
// the login is remembered.
export const updateSession = (user) => {
  saveSession(user, { remember: isSessionRemembered() });
};

export const readSession = () => {
  try {
    return parse(sessionStorage.getItem(SESSION_KEY)) || parse(localStorage.getItem(SESSION_KEY));
  } catch {
    return null;
  }
};

export const clearSession = () => {
  remove(sessionStorage);
  remove(localStorage);
};
