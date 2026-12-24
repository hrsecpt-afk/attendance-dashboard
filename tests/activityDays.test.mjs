import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withActivities, participantsOn, activityProblem, absencesCovered, parseActivities, withActivity } from '../src/utils/activityDays.js';
import { completeDay } from '../src/utils/dayStatuses.js';

const people = [1, 2, 3, 4].map(id => ({ id, name: `นาย คนที่${'หนึ่ง สอง สาม สี่'.split(' ')[id - 1]} ทดสอบ` }));
const date = '2026-12-24';
const camp = { id: 'a', name: 'เข้าค่าย', start: date, end: '2026-12-25', employeeIds: [1, 2, 3] };
const scan = (id, status = 'ontime', location_type = 'inside_school') => ({ check_type: 'check_in', checked_at: `${date}T01:00:00Z`, status, location_type, employees: { full_name: people[id - 1].name } });
const leave = (id) => ({ employee_name: people[id - 1].name, leave_type: 'ลาป่วย', start_date: date, end_date: date, status: 'approved' });

test('participants who would be absent count as gov; everybody else is untouched', () => {
  const saved = { statuses: { 1: 'absent', 2: 'present', 3: 'sick', 4: 'absent' } };
  const day = withActivities(saved, [camp], date);
  assert.deepEqual(day.statuses, { 1: 'gov', 2: 'present', 3: 'sick', 4: 'absent' });
  assert.deepEqual(day.byActivity, ['1']);
  assert.equal(saved.statuses[1], 'absent', 'the stored report is not modified');
  assert.equal(withActivities(saved, [camp], '2026-12-26'), saved, 'only on its days');
});

test('changing or deleting the activity takes the status back, but not one set by hand', () => {
  const stored = { statuses: { 1: 'gov', 4: 'gov' }, byActivity: ['1'] };
  assert.deepEqual(withActivities(stored, [], date).statuses, { 1: 'absent', 4: 'gov' });
  assert.equal(withActivities(stored, null, date), stored, 'activities not read yet: leave it alone');
});

test('a participant marked absent by hand stays absent', () => {
  assert.equal(withActivities({ statuses: { 1: 'absent' }, confirmedAbsent: ['1'] }, [camp], date).statuses[1], 'absent');
});

test('a day not loaded yet stays empty', () => {
  assert.deepEqual(withActivities({ statuses: {} }, [camp], date).statuses, {});
});

test('scan first, then leave, then the activity', () => {
  const day = completeDay({ employees: people, saved: { statuses: { 1: 'absent', 2: 'absent', 3: 'absent', 4: 'absent' } }, scans: [scan(1, 'late')], leaves: [leave(2)], activities: [camp], date });
  assert.deepEqual(day.entry.statuses, { 1: 'late', 2: 'sick', 3: 'gov', 4: 'absent' });
  assert.deepEqual(day.entry.byActivity, ['3']);
  assert.equal(day.entry.times[3], '-');
  assert.deepEqual(day.filled.map(f => [f.id, f.to, f.activity]), [[1, 'late', undefined], [2, 'sick', undefined], [3, 'gov', 'เข้าค่าย']]);
});

test('leave approved after the report was saved replaces the activity', () => {
  const saved = { statuses: { 1: 'gov' }, byActivity: ['1'] };
  const day = completeDay({ employees: people, saved, scans: [], leaves: [leave(1)], activities: [camp], date });
  assert.equal(day.entry.statuses[1], 'sick');
  assert.equal(day.conflicts.length, 0);
});

test('a day already completed has nothing left to fill', () => {
  const saved = { statuses: { 1: 'gov', 2: 'gov', 3: 'gov', 4: 'absent' }, byActivity: ['1', '2', '3'], times: {} };
  assert.equal(completeDay({ employees: people, saved, scans: [], leaves: [], activities: [camp], date }).filled.length, 0);
});

test('an unsaved day with nobody scanning is built from the activity, on a workday only', () => {
  const day = completeDay({ employees: people, saved: null, scans: [], leaves: [], activities: [camp], date });
  assert.deepEqual(day.entry.statuses, { 1: 'gov', 2: 'gov', 3: 'gov', 4: 'absent' });
  assert.equal(completeDay({ employees: people, saved: null, scans: [], leaves: [], activities: [camp], workday: false, date }), null);
});

test('who an activity would change, over the saved reports', () => {
  const reports = { [date]: { statuses: { 1: 'absent', 2: 'present' } }, '2026-12-25': { statuses: { 1: 'absent', 2: 'sick', 3: 'absent' } }, '2026-12-28': { statuses: { 1: 'absent' } } };
  assert.deepEqual(absencesCovered({ ...camp, employeeIds: [1, 2] }, reports), [{ date, id: '1' }, { date: '2026-12-25', id: '1' }]);
});

test('an activity needs a name, sensible dates and participants', () => {
  assert.equal(activityProblem(camp), '');
  assert.match(activityProblem({ ...camp, name: ' ' }), /ชื่อ/);
  assert.match(activityProblem({ ...camp, end: '2026-12-01' }), /วันสิ้นสุด/);
  assert.match(activityProblem({ ...camp, end: '2027-03-01' }), /31/);
  assert.match(activityProblem({ ...camp, employeeIds: [] }), /ผู้เข้าร่วม/);
  assert.throws(() => parseActivities('{}'));
  assert.equal(withActivity([camp], { ...camp, name: 'ใหม่' }).length, 1);
  assert.equal(participantsOn([camp], date).get('2'), 'เข้าค่าย');
});

// Usually somebody who joined later, picked along with the whole centre.
test('a participant the saved report has no status for is left out', () => {
  const saved = { statuses: { 1: 'absent', 4: 'present' } };
  assert.deepEqual(withActivities(saved, [camp], date).statuses, { 1: 'gov', 4: 'present' });
  assert.deepEqual(absencesCovered(camp, { [date]: saved }), [{ date, id: '1' }]);
  const day = completeDay({ employees: people, saved, scans: [scan(3)], leaves: [], activities: [camp], date });
  assert.deepEqual(day.entry.statuses, { 1: 'gov', 3: 'present', 4: 'present' });
});
