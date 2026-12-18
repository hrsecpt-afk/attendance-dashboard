import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  findInkBounds, signatureStateKey, buildSignatureRecord, parseSignatureRecord,
} from '../src/utils/leaveSignature.js';
import { cleanLeaveReason } from '../src/utils/leaveReason.js';

// RGBA pixels, all transparent, with ink at the given (x, y) points.
const canvasWith = (w, h, points) => {
  const data = new Uint8ClampedArray(w * h * 4);
  points.forEach(([x, y]) => { data[(y * w + x) * 4 + 3] = 255; });
  return data;
};

test('an untouched pad has no ink, so it cannot be submitted as a signature', () => {
  assert.equal(findInkBounds(canvasWith(10, 5, []), 10, 5), null);
});

test('the signature is cropped to where the ink is', () => {
  assert.deepEqual(findInkBounds(canvasWith(10, 5, [[2, 1], [7, 3]]), 10, 5), { x: 2, y: 1, w: 6, h: 3 });
});

test('faint anti-aliasing specks below the threshold are ignored', () => {
  const data = canvasWith(4, 4, []);
  data[(1 * 4 + 1) * 4 + 3] = 5;
  assert.equal(findInkBounds(data, 4, 4), null);
});

test('each request has its own storage key', () => {
  assert.equal(signatureStateKey('b1c2'), 'leave_signature:b1c2');
});

const PNG = 'data:image/png;base64,iVBORw0KGgo=';

test('a stored signature round-trips', () => {
  const raw = buildSignatureRecord({ image: PNG, status: 'approved', signerName: 'ผอ.', signedAt: '2026-12-18T09:00:00.000Z' });
  assert.deepEqual(parseSignatureRecord(raw), { image: PNG, status: 'approved', signerName: 'ผอ.', signedAt: '2026-12-18T09:00:00.000Z' });
});

// The value ends up in an <img src>: only a PNG data URL is accepted.
test('anything but a PNG data URL is refused', () => {
  assert.equal(parseSignatureRecord(JSON.stringify({ image: 'https://evil.example/x.png', signedAt: 'x' })), null);
  assert.equal(parseSignatureRecord(JSON.stringify({ image: 'javascript:alert(1)' })), null);
  assert.equal(parseSignatureRecord('{not json'), null);
  assert.equal(parseSignatureRecord(null), null);
  assert.throws(() => buildSignatureRecord({ image: 'data:text/html,x', status: 'approved' }));
});

test('the email and approval code are kept out of the reason people read', () => {
  assert.equal(cleanLeaveReason('ป่วย [EMAIL:a@b.com] [TOKEN:ut49e]'), 'ป่วย');
  assert.equal(cleanLeaveReason('[EMAIL:a@b.com] [TOKEN:x]'), '');
  assert.equal(cleanLeaveReason(null), '');
});
