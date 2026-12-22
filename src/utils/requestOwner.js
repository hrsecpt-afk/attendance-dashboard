// Whose request is this? Leave and duty rows are stored without a roster id
// (the scan project's column is a uuid, the roster uses integers), so the name
// decides. The whole name has to match, titles and spacing aside.
import { cleanNameForMatch } from './nameMatch.js';

export const isOwnRequest = (request, user, rosterName = '') => {
  if (!request || !user) return false;
  if (request.employee_id != null && user.employeeId != null
    && String(request.employee_id) === String(user.employeeId)) return true;
  const name = cleanNameForMatch(request.employee_name);
  return !!name && [user.displayName, rosterName].some((own) => cleanNameForMatch(own) === name);
};

// Teachers may cancel, submit or complete only their own requests.
export const canManageRequest = (request, user, rosterName = '') =>
  !!user && (user.role !== 'user' || isOwnRequest(request, user, rosterName));
