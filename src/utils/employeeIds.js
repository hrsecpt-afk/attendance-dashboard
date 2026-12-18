// The id a newly added employee gets.
//
// Highest id on the roster + 1 is not enough on its own. Logins point at
// employees by id, and an id can disappear from the roster while a login still
// points at it - the employee was deleted, or a device with an older copy wrote
// that copy back over the cloud roster. The next new person would then take
// that id, and the old login would open as somebody else. So ids that any login
// still refers to count as taken too.
export const nextEmployeeId = (roster, users) => {
  let max = 0;
  (roster || []).forEach(e => {
    if (typeof e?.id === 'number' && Number.isFinite(e.id) && e.id > max) max = e.id;
  });
  (users || []).forEach(u => {
    const id = Number(u?.employeeId);
    if (u?.employeeId != null && u.employeeId !== '' && Number.isInteger(id) && id > max) max = id;
  });
  return max + 1;
};
