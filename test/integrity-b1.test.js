'use strict';

// Security pass B1.5 and B1.6: integrity detectors on staged data.
const test = require('node:test');
const assert = require('node:assert');
const { collusion, botPatterns } = require('../server/integrity');

const day = Date.UTC(2026, 10, 20);
const match = (id, mode, players) => ({ id, mode, createdAt: new Date(day).toISOString(), players: players.map(([playerId, rank]) => ({ playerId, rank })) });

test('a staged win-trading pair is flagged twice (repeat pair + lopsided record); a normal rivalry is not', () => {
  const ms = [];
  for (let i = 0; i < 8; i++) ms.push(match(`wt${i}`, 'private', [['booster', 1], ['feeder', 2]]));
  for (let i = 0; i < 8; i++) ms.push(match(`fair${i}`, 'quick', [['amy', i % 2 ? 1 : 2], ['ben', i % 2 ? 2 : 1], ['cat', 3]]));
  const flags = collusion(ms);
  const kinds = (a, b) => flags.filter((f) => f.playerIds.includes(a) && f.playerIds.includes(b)).map((f) => f.kind).sort();
  assert.deepStrictEqual(kinds('booster', 'feeder'), ['repeat_pair', 'win_trading']);
  const wt = flags.find((f) => f.kind === 'win_trading');
  assert.strictEqual(wt.playerIds[0], 'booster', 'the player who benefits is listed first');
  assert.strictEqual(wt.evidence.meetings, 8);
  assert.ok(!kinds('amy', 'ben').includes('win_trading'), 'a 50/50 rivalry is not win-trading');
});

test('big public lobbies do not create pair flags', () => {
  const ms = [];
  for (let i = 0; i < 10; i++) ms.push(match(`big${i}`, 'quick', [['a', 1], ['b', 2], ['c', 3], ['d', 4]]));
  assert.strictEqual(collusion(ms).length, 0);
});

test('card targeting by one attacker and by a group', () => {
  const ev = [];
  for (let i = 0; i < 5; i++) ev.push({ matchId: `m${i}`, attackerId: 'bully', targetId: 'victim' });
  for (let i = 0; i < 3; i++) { ev.push({ matchId: `g${i}`, attackerId: 'x', targetId: 'v2' }); ev.push({ matchId: `g${i}`, attackerId: 'y', targetId: 'v2' }); }
  ev.push({ matchId: 'solo', attackerId: 'once', targetId: 'victim' });
  const flags = collusion([], ev);
  assert.ok(flags.some((f) => f.kind === 'card_targeting' && f.playerIds.join() === 'bully,victim'));
  assert.ok(flags.some((f) => f.kind === 'card_gang' && f.evidence.target === 'v2' && f.evidence.count === 3));
  assert.ok(!flags.some((f) => f.playerIds.includes('once')));
});

test('same device or network accounts that play each other', () => {
  const ms = [match('s1', 'private', [['alt1', 1], ['alt2', 2]]), match('s2', 'private', [['alt1', 1], ['alt2', 2]])];
  const logins = [{ playerId: 'alt1', network: 'n1', device: 'd1' }, { playerId: 'alt2', network: 'n1', device: 'd1' }];
  const f = collusion(ms, [], logins).find((x) => x.kind === 'shared_network');
  assert.ok(f && f.evidence.sameDevice);
});

test('a scripted trader is flagged; a human-like one is not', () => {
  const trades = [];
  // Script: an action every 3.000 s, 25 per match, same opening in 5 matches, near-instant double actions.
  for (let m = 0; m < 5; m++) for (let i = 0; i < 25; i++) trades.push({ playerId: 'bot', matchId: `b${m}`, at: day + m * 3600e3 + i * 3000, symbol: 'EURUSD', direction: i % 2 ? 'SELL' : 'BUY', lots: 1 });
  for (let i = 0; i < 10; i++) { trades.push({ playerId: 'bot', matchId: 'b0', at: day + 500000 + i * 5000, symbol: 'X', direction: 'BUY', lots: 1 }); trades.push({ playerId: 'bot', matchId: 'b0', at: day + 500000 + i * 5000 + 40, symbol: 'X', direction: 'SELL', lots: 1 }); }
  // Human: irregular gaps, different openings.
  let t = day;
  const seed = [7, 13, 4, 22, 9, 31, 5, 17, 11, 26, 8, 19, 3, 28, 14, 6, 21, 12, 35, 10, 16, 24, 2, 30, 15];
  for (let m = 0; m < 5; m++) for (let i = 0; i < 25; i++) { t += seed[(i + m * 3) % seed.length] * 1000; trades.push({ playerId: 'human', matchId: `h${m}`, at: t, symbol: ['EURUSD', 'XAUUSD', 'BTCUSD'][(i + m) % 3], direction: (i * m) % 2 ? 'SELL' : 'BUY', lots: [0.1, 0.5, 1][(i + 2 * m) % 3] }); }
  const flags = botPatterns(trades);
  const of = (p) => flags.filter((f) => f.playerIds[0] === p).map((f) => f.kind).sort();
  assert.ok(of('bot').includes('bot_fast'), 'fast double actions');
  assert.ok(of('bot').includes('bot_sequence'), 'same opening in many matches');
  assert.deepStrictEqual(of('human'), [], 'no flags on irregular human play');
});

test('pure machine-regular timing is flagged on its own', () => {
  const trades = Array.from({ length: 30 }, (_, i) => ({ playerId: 'metro', matchId: 'm', at: day + i * 2000, symbol: 'X', direction: 'BUY', lots: 1 }));
  assert.ok(botPatterns(trades).some((f) => f.kind === 'bot_regular'));
});

test('round-the-clock trading inside one day is flagged', () => {
  const trades = Array.from({ length: 22 }, (_, h) => ({ playerId: 'owl', matchId: `n${h}`, at: day + h * 3600e3 + 60000, symbol: 'X', direction: 'BUY', lots: 1 }));
  assert.ok(botPatterns(trades).some((f) => f.kind === 'bot_nonstop'));
});

test('private rooms never count toward ranked progress', () => {
  const { MATCH_MODES } = require('../server/gameEngine');
  assert.strictEqual(MATCH_MODES.private.ranked, false);
  assert.strictEqual(MATCH_MODES.private.ratingKey, null);
});
