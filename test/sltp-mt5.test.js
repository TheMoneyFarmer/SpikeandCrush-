'use strict';

// Stop loss / take profit work like MT5: a modify is checked against the price
// the position closes at right now (Bid for a BUY, Ask for a SELL), a stop may
// be moved past the entry into profit, and a level the price reaches closes
// the trade at once.

process.env.SUPABASE_URL = '';
const test = require('node:test');
const assert = require('node:assert');
const instruments = require('../server/instruments');
const { createGameEngine } = require('../server/gameEngine');
const sabotage = require('../server/sabotage');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ALL = Object.keys(sabotage.CARDS);
let last = {};
const io = { to: () => ({ emit: (ev, p) => { if (ev === 'price:update' && p.prices) last = p.prices; } }), emit() {}, sockets: { sockets: new Map() } };
const engine = createGameEngine(io, () => {}, () => {}, () => {}, () => true);

async function startMatch(tag) {
  const match = await engine.createMatch('quick', {});
  for (let i = 0; i < 2; i++) engine.joinMatch(match, { id: `${tag}${i}`, username: `${tag}${i}`, war_rating: 1000, unlockedCards: ALL }, `${tag}s${i}`);
  engine.forceStartLobby(match.id);
  for (let i = 0; i < 60 && match.status !== 'active'; i++) await wait(250);
  await wait(1200);
  return match;
}
async function finish(match) {
  match.startedAt = Date.now() - (match.config.durationSeconds + 2) * 1000;
  for (let i = 0; i < 40 && match.status !== 'finished'; i++) await wait(250);
}

test('modify: wrong-side levels are refused, a stop past entry is allowed, levels close the trade', async () => {
  instruments.preloadAll();
  const match = await startMatch('mt');
  try {
  const pid = 'mt0';
  const player = match.players[pid];
  const sym = match.instruments[0];
  const inst = instruments.getInstrument(sym);
  const r = engine.openTrade(match.id, pid, { symbol: sym, direction: 'BUY', lots: inst.minLot || 0.01 });
  assert.ok(r.success, r.error);
  const q = last[sym];

  // SL above the Bid on a BUY would fire at once: refused, levels unchanged.
  const bad = engine.setStopLossTakeProfit(match.id, pid, r.position.id, { stopLoss: q.ask + inst.pipSize * 50 });
  assert.strictEqual(bad.success, false);
  assert.match(bad.error, /below the Bid/);
  assert.strictEqual(r.position.stopLoss, null);
  // TP below the Bid on a BUY: refused.
  const badTp = engine.setStopLossTakeProfit(match.id, pid, r.position.id, { takeProfit: q.bid - inst.pipSize * 50 });
  assert.strictEqual(badTp.success, false);

  // A stop past the entry is fine as long as it is below the Bid (trailing into profit).
  const pos = r.position;
  pos.entryPrice = q.bid - inst.pipSize * 500; // entry well below the Bid = in profit
  const trail = engine.setStopLossTakeProfit(match.id, pid, pos.id, { stopLoss: Number((q.bid - inst.pipSize * 100).toFixed(inst.decimals)) });
  assert.ok(trail.success, trail.error);
  assert.ok(pos.stopLoss > pos.entryPrice, 'stop moved into profit');

  // A tight SL/TP set by modify closes the trade once the price reaches either.
  // One pip either side of the Bid: the next few price steps cross one of them.
  const cur = last[sym];
  const band = inst.pipSize;
  const ok = engine.setStopLossTakeProfit(match.id, pid, pos.id, { stopLoss: Number((cur.bid - band).toFixed(inst.decimals)), takeProfit: Number((cur.bid + band).toFixed(inst.decimals)) });
  assert.ok(ok.success, ok.error);
  const t0 = Date.now();
  while (player.positions.length && Date.now() - t0 < 30000) await wait(250);
  assert.strictEqual(player.positions.length, 0, 'closed by its SL or TP');
  } finally {
    await finish(match);
  }
});
