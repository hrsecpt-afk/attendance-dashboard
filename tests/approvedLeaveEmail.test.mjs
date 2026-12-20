import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { extractApplicantEmail, isValidEmail, sendApprovedLeaveEmail } from '../src/utils/approvedLeaveEmail.js';

test('the requester email is read from where the form stores it', () => {
  assert.equal(extractApplicantEmail('ป่วย [EMAIL:pattama.w@gmail.com] [TOKEN:x]'), 'pattama.w@gmail.com');
  assert.equal(extractApplicantEmail('ป่วย [TOKEN:x]'), null);
  assert.equal(extractApplicantEmail('[EMAIL:not-an-email] [TOKEN:x]'), null);
});

test('email format check', () => {
  assert.equal(isValidEmail('benben19052532@gmail.com'), true);
  assert.equal(isValidEmail(' a@b.co '), true);
  assert.equal(isValidEmail('a@b'), false);
  assert.equal(isValidEmail('a b@c.com'), false);
  assert.equal(isValidEmail(''), false);
});

const fakeFetch = (reply) => {
  const calls = [];
  const fn = async (url, opts) => { calls.push({ url, opts }); return reply(url, opts); };
  fn.calls = calls;
  return fn;
};

// Apps Script web apps answer a "simple" POST (text/plain) without a CORS
// preflight; application/json would be blocked.
test('the PDF goes to the script as plain-text JSON, without the data: prefix', async () => {
  const f = fakeFetch(() => new Response(JSON.stringify({ ok: true, sentTo: 'a***@gmail.com' })));
  const res = await sendApprovedLeaveEmail({
    scriptUrl: 'https://script.google.com/macros/s/X/exec',
    requestId: 'req-1', filename: 'ใบลา.pdf', pdfDataUri: 'data:application/pdf;filename=generated.pdf;base64,JVBERi0x', fetchImpl: f,
  });
  assert.deepEqual(res, { ok: true, sentTo: 'a***@gmail.com' });
  assert.equal(f.calls[0].opts.headers['Content-Type'], 'text/plain;charset=utf-8');
  assert.deepEqual(JSON.parse(f.calls[0].opts.body), { requestId: 'req-1', filename: 'ใบลา.pdf', pdfBase64: 'JVBERi0x' });
});

test('not configured, refused, or unreachable is reported, never thrown', async () => {
  assert.deepEqual(await sendApprovedLeaveEmail({ scriptUrl: '', requestId: 'r', pdfDataUri: 'data:;base64,x' }),
    { ok: false, error: 'not_configured' });
  const refused = fakeFetch(() => new Response(JSON.stringify({ ok: false, error: 'not_approved' })));
  assert.deepEqual(await sendApprovedLeaveEmail({ scriptUrl: 'https://s', requestId: 'r', pdfDataUri: 'data:;base64,x', fetchImpl: refused }),
    { ok: false, error: 'not_approved' });
  const down = fakeFetch(() => { throw new Error('offline'); });
  assert.equal((await sendApprovedLeaveEmail({ scriptUrl: 'https://s', requestId: 'r', pdfDataUri: 'data:;base64,x', fetchImpl: down })).error, 'network');
});

// The Apps Script decides from the database, never from what the browser says.
const script = readFileSync(new URL('../scripts/apps-script/send-approved-leave.gs', import.meta.url), 'utf8');
const ctx = {}; vm.createContext(ctx); vm.runInContext(script, ctx);
const plan = ctx.planApprovedLeaveEmail;

test('script: sends only an approved request, to the email stored with it', () => {
  const req = { id: 'r1', status: 'approved', reason: 'ป่วย [EMAIL:t@gmail.com] [TOKEN:x]' };
  assert.deepEqual(JSON.parse(JSON.stringify(plan(req, 0))), { send: true, to: 't@gmail.com' });
  assert.equal(plan({ ...req, status: 'pending' }, 0).error, 'not_approved');
  assert.equal(plan({ ...req, status: 'rejected' }, 0).error, 'not_approved');
  assert.equal(plan(null, 0).error, 'not_found');
  assert.equal(plan({ ...req, reason: 'ป่วย' }, 0).error, 'no_email');
});

test('script: a request can be emailed only a few times, so the link cannot be used to spam', () => {
  const req = { id: 'r1', status: 'approved', reason: '[EMAIL:t@gmail.com]' };
  assert.equal(plan(req, 2).send, true);
  assert.equal(plan(req, 3).error, 'send_limit');
});
