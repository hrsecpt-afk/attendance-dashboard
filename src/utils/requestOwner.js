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

// A `like` filter value that finds every way this person's name has been typed
// ("นางสาววรางคณา อาชีวะ", "นางสาว วรางคณา  อาชีวะ"). It can also let a longer
// name through, so check the rows with isOwnRequest. '' for an empty name.
export const nameLikePattern = (name) => {
  const parts = String(name || '').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s*[([（].*$/, '').trim().split(/\s+/);
  const last = parts.length > 1 ? parts.pop() : '';
  const first = cleanNameForMatch(parts.join(' '));
  return first ? `*${[first, last].filter(Boolean).join('*')}*` : '';
};
