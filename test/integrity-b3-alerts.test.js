'use strict';

// Security pass B3.3: new-device sign-in alerts.
const test = require('node:test');
const assert = require('node:assert');
const la = require('../server/loginAlerts');

const CHROME_WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const CHROME_WIN_NEWER = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0 Safari/537.36';
const SAFARI_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

test('device labels are broad, so a browser update is not a new device', () => {
  assert.strictEqual(la.deviceLabel(CHROME_WIN), 'Chrome on Windows');
  assert.strictEqual(la.deviceLabel(CHROME_WIN_NEWER), 'Chrome on Windows');
  assert.strictEqual(la.deviceLabel(SAFARI_IPHONE), 'Safari on iPhone');
  assert.ok(!la.isNewDevice(CHROME_WIN_NEWER, [{ user_agent: CHROME_WIN }]));
  assert.ok(la.isNewDevice(SAFARI_IPHONE, [{ user_agent: CHROME_WIN }]));
  assert.ok(!la.isNewDevice(SAFARI_IPHONE, []), 'the first sign-in never alerts');
});

test('the alert names the device and country only, and says what to do', () => {
  const m = la.alertEmail({ username: 'trader', device: 'Safari on iPhone', country: la.countryName('AE'), when: 'now' });
  assert.match(m.text, /Safari on iPhone in United Arab Emirates/);
  assert.match(m.text, /Sign out all other devices/);
  assert.match(m.text, /never ask for your password/);
  assert.ok(!/\d+\.\d+\.\d+\.\d+/.test(m.text + m.html), 'no IP address');
  assert.strictEqual(la.countryName('XX'), null, 'unknown country left out');
});

test('alerts once per hour per account and never on a known device', async () => {
  let t = 0;
  const sent = [];
  const history = { p1: [{ user_agent: CHROME_WIN }] };
  const alert = la.createLoginAlerts({ loadRecent: async (id) => history[id] || [], send: async (m) => sent.push(m), now: () => t });
  const player = { id: 'p1', email: 'p1@example.com', username: 'p1' };
  assert.strictEqual(await alert({ player, userAgent: CHROME_WIN_NEWER }), false);
  assert.strictEqual(await alert({ player, userAgent: SAFARI_IPHONE, countryCode: 'AE' }), true);
  assert.strictEqual(await alert({ player, userAgent: SAFARI_IPHONE }), false, 'throttled');
  t += 61 * 60 * 1000;
  assert.strictEqual(await alert({ player, userAgent: SAFARI_IPHONE }), true);
  assert.strictEqual(sent.length, 2);
  const broken = la.createLoginAlerts({ loadRecent: async () => { throw new Error('db down'); }, send: async () => {} });
  assert.strictEqual(await broken({ player, userAgent: SAFARI_IPHONE }), false, 'a failure never blocks sign-in');
});
