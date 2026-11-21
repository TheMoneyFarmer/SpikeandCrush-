'use strict';

// Security pass B2.1, B3.1, B3.5: names, throwaway emails, breached passwords, sign-up limit.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const r = require('../server/accountRules');

test('staff, site and partner look-alike names are refused', () => {
  for (const n of ['Admin', 'adm1n', 'SUPPORT_', 'Support_Team', 'the_moderator', 'SpikeAndCrush', 'spike_and_crush', 'Sp1keCrush', 'official_x', 'root', 'Staff99'])
    assert.ok(r.nameProblem(n), n);
  assert.ok(r.nameProblem('IC_Markets_fx', ['IC Markets']), 'a partner name inside the username');
  for (const n of ['trader_jo', 'Dubai_Scalper', 'GoldBull_77', 'Sarah', 'Mike2024', 'NightTrader', 'pipster']) assert.strictEqual(r.nameProblem(n), null, n);
});

test('offensive names are refused, including number spellings', () => {
  for (const n of ['fuckyou', 'sh1tlord', 'Bitch_Please']) assert.ok(r.nameProblem(n), n);
});

test('throwaway inboxes are refused, normal ones are fine', () => {
  for (const e of ['a@mailinator.com', 'A@YOPMAIL.COM', 'x@sub.guerrillamail.com', 'z@10minutemail.com']) assert.ok(r.isDisposableEmail(e), e);
  for (const e of ['a@gmail.com', 'b@outlook.com', 'c@icloud.com', 'delivered@resend.dev', 'me@company.ae']) assert.ok(!r.isDisposableEmail(e), e);
});

test('breached password check sends only a 5-character prefix and finds the match', async () => {
  const pw = 'Password1';
  const hash = crypto.createHash('sha1').update(pw).digest('hex').toUpperCase();
  let asked = null;
  const fake = async (url) => { asked = url; return { ok: true, text: async () => `0000000000000000000000000000000000A:3\r\n${hash.slice(5)}:52000\r\n` }; };
  assert.strictEqual(await r.breachedCount(pw, { fetchImpl: fake }), 52000);
  assert.ok(asked.endsWith(`/range/${hash.slice(0, 5)}`), 'only the prefix is sent');
  assert.ok(!asked.includes(pw) && !asked.includes(hash.slice(5)), 'never the password or the rest of the hash');
  assert.strictEqual(await r.breachedCount('Not-in-the-list-9', { fetchImpl: fake }), 0);
  assert.strictEqual(await r.breachedCount(pw, { fetchImpl: async () => { throw new Error('down'); } }), null, 'service down lets sign-ups continue');
});

test('sign-ups per network per day, never local test addresses', () => {
  let t = 0;
  const lim = r.createSignupLimiter({ perDay: 2, now: () => t });
  assert.ok(lim.take('203.0.113.5'));
  assert.ok(lim.take('203.0.113.5'));
  assert.ok(!lim.take('203.0.113.5'));
  assert.ok(lim.take('203.0.113.6'));
  for (let i = 0; i < 5; i++) assert.ok(lim.take('127.0.0.1'));
  t += 24 * 60 * 60 * 1000 + 1;
  assert.ok(lim.take('203.0.113.5'), 'clears after a day');
});
