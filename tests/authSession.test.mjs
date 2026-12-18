import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { makeLocalStorage } from './helpers.mjs';
import { saveSession, readSession, clearSession, updateSession, SESSION_KEY } from '../src/utils/authSession.js';

const director = { id: 7, username: 'director', password: 'secret', role: 'director', displayName: 'ผอ.' };
beforeEach(() => {
  globalThis.localStorage = makeLocalStorage();
  globalThis.sessionStorage = makeLocalStorage();
});

test('a normal login lasts only for this tab', () => {
  saveSession(director, { remember: false });
  assert.equal(globalThis.localStorage.getItem(SESSION_KEY), null);
  assert.equal(readSession().username, 'director');
});

// Telegram opens links in its own browser, which forgets the tab session each
// time; a remembered login survives that.
test('a remembered login survives a new tab', () => {
  saveSession(director, { remember: true });
  globalThis.sessionStorage = makeLocalStorage(); // new tab / new in-app browser
  assert.equal(readSession().username, 'director');
});

test('the password is never stored', () => {
  saveSession(director, { remember: true });
  assert.equal(readSession().password, undefined);
  assert.doesNotMatch(globalThis.localStorage.getItem(SESSION_KEY), /secret/);
  assert.doesNotMatch(globalThis.sessionStorage.getItem(SESSION_KEY), /secret/);
});

test('logging out forgets both', () => {
  saveSession(director, { remember: true });
  clearSession();
  assert.equal(readSession(), null);
  assert.equal(globalThis.localStorage.getItem(SESSION_KEY), null);
});

test('an update keeps a remembered login remembered, and an unremembered one not', () => {
  saveSession(director, { remember: true });
  updateSession({ ...director, displayName: 'ผู้อำนวยการ' });
  globalThis.sessionStorage = makeLocalStorage();
  assert.equal(readSession().displayName, 'ผู้อำนวยการ');

  clearSession();
  saveSession(director, { remember: false });
  updateSession({ ...director, displayName: 'x' });
  assert.equal(globalThis.localStorage.getItem(SESSION_KEY), null);
});

test('a broken stored value is treated as logged out', () => {
  globalThis.localStorage.setItem(SESSION_KEY, '{not json');
  assert.equal(readSession(), null);
});
