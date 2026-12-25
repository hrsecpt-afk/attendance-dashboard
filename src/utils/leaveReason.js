// The request form stores more than the reason in the reason column, because
// the scan project's table has no columns for it, as [NAME:value|value|…]:
//   EMAIL  where to send the approved form      TOKEN  an approval code
//   LAST   the previous leave                   TAKEN  days already taken this year
//   ORD    the details of an ordination
// None of it is meant for people to read.
export const cleanLeaveReason = (reason) => String(reason ?? '')
  .replace(/\[(EMAIL|TOKEN|LAST|TAKEN|ORD):.*?\]/g, '')
  .replace(/\s+/g, ' ')
  .trim();

const writeTag = (name, values) =>
  `[${name}:${values.map((v) => String(v ?? '').replace(/[|\]\n]/g, ' ').trim()).join('|')}]`;
const readTag = (name, request) => {
  const found = new RegExp(`\\[${name}:(.*?)\\]`).exec(String(request?.reason ?? ''));
  return found ? found[1].split('|') : null;
};

// `last`: { type, start, end, days }; '' when there was no previous leave.
export const lastLeaveTag = (last) => (last?.type ? writeTag('LAST', [last.type, last.start, last.end, last.days]) : '');
export const lastLeaveOf = (request) => {
  const [type, start, end, days] = readTag('LAST', request) || [];
  return { type: type || null, start: start || null, end: end || null, days: days ? Number(days) : null };
};

// Days taken this fiscal year before this request, for the table on the form.
const TAKEN_FIELDS = ['sick', 'personal', 'maternity'];
export const leaveTakenTag = (taken) => writeTag('TAKEN', TAKEN_FIELDS.map((field) => Number(taken?.[field]) || 0));
// null for requests made before this was recorded
export const leaveTakenOf = (request) => {
  const values = readTag('TAKEN', request);
  return values && Object.fromEntries(TAKEN_FIELDS.map((field, i) => [field, Number(values[i]) || 0]));
};

// What แบบใบลาอุปสมบท asks for
const ORDINATION_FIELDS = [
  'birthDate', 'serviceStart', 'ordainedBefore', 'temple', 'templeAddress', 'templePhone',
  'ordinationDate', 'stayTemple', 'stayAddress',
];
export const EMPTY_ORDINATION = { ...Object.fromEntries(ORDINATION_FIELDS.map((field) => [field, ''])), ordainedBefore: 'no' };
export const ordinationTag = (details) => writeTag('ORD', ORDINATION_FIELDS.map((field) => details[field]));
export const ordinationOf = (request) => {
  const values = readTag('ORD', request);
  return values
    ? Object.fromEntries(ORDINATION_FIELDS.map((field, i) => [field, values[i] || '']))
    : { ...EMPTY_ORDINATION, ordainedBefore: '' };
};
