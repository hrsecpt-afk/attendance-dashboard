import { test } from 'node:test';
import assert from 'node:assert/strict';
import { timeForStatus } from '../src/utils/checkInTimes.js';

test('marking somebody present never invents a time', () => {
  assert.equal(timeForStatus('present', undefined), '-');
  assert.equal(timeForStatus('late', '-'), '-');
});

test('a real time comes back when a status is corrected', () => {
  assert.equal(timeForStatus('present', '07:41:02'), '07:41:02');
  assert.equal(timeForStatus('late', '08:31:00'), '08:31:00');
  assert.equal(timeForStatus('absent', '07:41:02'), '-');
  assert.equal(timeForStatus('sick', '07:41:02'), '-');
});
