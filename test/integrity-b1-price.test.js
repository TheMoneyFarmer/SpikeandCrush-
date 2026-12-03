'use strict';

// Security pass B1.1: fills use the server price, never the client's; stale prices refuse new orders.
const test = require('node:test');
const assert = require('node:assert');
process.env.SUPABASE_URL = '';
const { createGameEngine } = require('../server/gameEngine');

function setup() {
  const io = { to: () => ({ emit() {} }), emit() {}, sockets: { sockets: new Map() } };
  const engine = createGameEngine(io, () => {}, () => {}, () => {}, () => true);
  return engine;
}

test('a forged client price and timestamp are ignored, and a stale price refuses new orders', async () => {
  const engine = setup();
  const made = await engine.createMatch('solo');
  const match = typeof made === 'string' ? engine.getMatch(made) : engine.getMatch(made.id || made.matchId) || made;
  const res = engine.joinMatch(match, { id: 'p1', username: 'p1', war_rating: 1000 }, null);
  assert.ok(res.success, JSON.stringify(res));
  match.status = 'active';
  match.startedAt = Date.now() - 30000;
  const symbol = match.instruments[0];
  match.lastPriceAt = Date.now();
  const forged = engine.openTrade(match.id, 'p1', { symbol, direction: 'BUY', lots: 0.01, price: 0.000001, entryPrice: 0.000001, timestamp: 0, ts: 0 });
  assert.ok(forged.success, JSON.stringify(forged));
  const pos = match.players.p1.positions[0];
  assert.ok(pos.entryPrice > 0.001, `filled at the server price (${pos.entryPrice}), not the forged one`);
  match.lastPriceAt = Date.now() - 5000;
  const stale = engine.openTrade(match.id, 'p1', { symbol, direction: 'BUY', lots: 0.01 });
  assert.strictEqual(stale.success, false);
  assert.ok(stale.stalePrice, 'refused with the stale-price reason');
  const closed = engine.closeTrade(match.id, 'p1', pos.id);
  assert.ok(closed.success !== false, 'closing still works during a stall');
  match.status = 'finished';
  for (const t of Object.values(match.timers || {})) clearTimeout(t), clearInterval(t);
});
