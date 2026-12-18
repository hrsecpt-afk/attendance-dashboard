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
// (title-free, surname included) and no account that stays where it is holds
// that employee.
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
  const correctHolders = new Set(); // employee ids held by correctly linked accounts

  (users || []).forEach(u => {
    const linkedId = idOf(u.employeeId);
    const nameKey = cleanNameForMatch(u.displayName);
    if (!linkedId || !nameKey) return; // nothing to repair, or nothing to repair it by
    const linked = employeeById.get(linkedId);
    if (linked && cleanNameForMatch(linked.name) === nameKey) {
      correctHolders.add(linkedId);
      return;
    }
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
    if (correctHolders.has(String(target.id))) return leave(u, 'บุคลากรคนนี้ผูกกับบัญชีอื่นอยู่แล้ว');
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

  // Two accounts wanting the same employee: neither can be right on its own.
  const wanted = new Map();
  proposals.forEach(p => wanted.set(p.toEmployeeId, (wanted.get(p.toEmployeeId) || 0) + 1));
  proposals.forEach((p, userId) => {
    if (wanted.get(p.toEmployeeId) > 1) {
      proposals.delete(userId);
      leave(p, 'มีหลายบัญชีชื่อเดียวกันที่ต้องการบุคลากรคนนี้');
    }
  });

  // A target is free only if every account still linked to it is moving away.
  // Dropping one move can keep its old employee taken, so repeat until stable.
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
        leave(p, 'บุคลากรคนนี้ผูกกับบัญชีอื่นอยู่แล้ว');
        changed = true;
      }
    });
  }

  return { relinks: [...proposals.values()], unresolved };
};
