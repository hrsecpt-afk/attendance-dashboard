// ============================================================================
// Repairing logins that point at the wrong employee
// ----------------------------------------------------------------------------
// When the roster was overwritten, employee ids were handed to different
// people, so some logins now open somebody else's records. An account's display
// name is still the person it was made for, so it can be relinked by name - but
// only where that is unambiguous. Anything else is left for an admin to choose.
// ============================================================================

import { cleanNameForMatch } from './nameMatch.js';

const idOf = (value) => (value == null || value === '' ? null : String(value));

// Returns { relinks, unresolved } and changes nothing.
//   relinks:    { userId, username, displayName, fromEmployeeId, fromName, toEmployeeId, toName }
//   unresolved: { userId, username, displayName, reason }
// An account is moved only when exactly one employee has its full name
// (title-free, surname included), and no account of a *different* person that
// stays where it is holds that employee. Accounts with the same name are the
// same person - auto-enrolment gave some people two or three logins - so they
// may share an employee: that keeps every login the person might use working.
export const planAccountRelinks = (users, employees) => {
  const employeeById = new Map((employees || []).map(e => [String(e.id), e]));
  const employeesByName = new Map();
  (employees || []).forEach(e => {
    const key = cleanNameForMatch(e.name);
    if (!key) return;
    if (!employeesByName.has(key)) employeesByName.set(key, []);
    employeesByName.get(key).push(e);
  });

  const unresolved = [];
  const proposals = new Map(); // userId → proposal
  const wrongUsers = [];

  (users || []).forEach(u => {
    const linkedId = idOf(u.employeeId);
    const nameKey = cleanNameForMatch(u.displayName);
    if (!linkedId || !nameKey) return; // nothing to repair, or nothing to repair it by
    const linked = employeeById.get(linkedId);
    if (linked && cleanNameForMatch(linked.name) === nameKey) return; // linked correctly
    wrongUsers.push({ user: u, linkedId, linked, nameKey });
  });

  // Takes either a user or a dropped proposal (which carries userId, not id).
  const leave = (u, reason) => unresolved.push({
    userId: u.userId ?? u.id, username: u.username, displayName: u.displayName, reason,
  });

  wrongUsers.forEach(({ user: u, linkedId, linked, nameKey }) => {
    const matches = employeesByName.get(nameKey) || [];
    if (matches.length === 0) return leave(u, 'ไม่พบบุคลากรชื่อนี้ในรายชื่อ');
    if (matches.length > 1) return leave(u, 'มีบุคลากรชื่อ-นามสกุลนี้มากกว่า 1 คน');
    const target = matches[0];
    proposals.set(u.id, {
      userId: u.id,
      username: u.username,
      displayName: u.displayName,
      fromEmployeeId: linkedId,
      fromName: linked ? linked.name : null,
      toEmployeeId: String(target.id),
      toName: target.name,
    });
  });

  // An account linked to the wrong person that cannot be moved still holds that
  // person's employee, and handing it to someone else would put two different
  // people on one record. Dropping a move can keep its old employee taken in
  // turn, so repeat until stable. (Correctly linked holders never block: they
  // have the target's name, so they are the same person.)
  let changed = true;
  while (changed) {
    changed = false;
    const stillHeld = new Set();
    wrongUsers.forEach(({ user: u, linkedId }) => {
      if (!proposals.has(u.id)) stillHeld.add(linkedId);
    });
    proposals.forEach((p, userId) => {
      if (stillHeld.has(p.toEmployeeId)) {
        proposals.delete(userId);
        leave(p, 'บุคลากรคนนี้ยังผูกกับบัญชีของคนอื่นที่ย้ายอัตโนมัติไม่ได้');
        changed = true;
      }
    });
  }

  return { relinks: [...proposals.values()], unresolved };
};
