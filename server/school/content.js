'use strict';

// Chart School content: loads the round pools (data/school/pools.json.gz),
// draws a fresh set of rounds for each play, and splits every round into what
// the player may see before answering (question) and what only comes back
// after the server has graded the answer (reveal). Answers never leave the
// server before the player commits.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const K = require('./candles');

const FILE = path.join(__dirname, '..', '..', 'data', 'school', 'pools.json.gz');
let POOLS = null;
function pools() {
  if (!POOLS) POOLS = JSON.parse(zlib.gunzipSync(fs.readFileSync(FILE)).toString());
  return POOLS;
}

// Path order and tiers (the client shows titles and lessons; the server owns order and unlocks)
const TIERS = [[1, 2, 3, 4, 5, 101], [6, 7, 8, 102], [9, 10, 11, 103], [12, 13, 14, 15, 16, 17, 104], [18, 19, 20, 21, 22, 23, 24, 105]];
const ORDER = TIERS.flat();
const BOSSES = new Set([101, 102, 103, 104, 105]);
const tierOf = (id) => TIERS.find((t) => t.includes(id));

const shuffle = (a, rnd = Math.random) => { const b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
const pickFrom = (arr, avoid) => { const free = arr.filter((x) => !avoid.has(x.id) && !avoid.has(`${x.sym}${x.at}`)); const pool = free.length ? free : arr; return pool.length ? pool[Math.floor(Math.random() * pool.length)] : null; };

function levelInfo(id) { return pools().levels[id] || null; }
function levelList() {
  const L = pools().levels;
  return ORDER.map((id) => ({ id, boss: BOSSES.has(id), n: L[id].mix.length, kinds: L[id].mix.map((m) => m.k), stats: L[id].stats || null }));
}

// A fresh set of rounds for one play. `blocked` holds chart ids an admin removed;
// `recent` holds chart ids this player saw in their last plays, avoided when possible.
function draw(levelId, { blocked = new Set(), recent = new Set() } = {}) {
  const P = pools(); const L = P.levels[levelId]; if (!L) throw new Error('Unknown level');
  const avoid = new Set([...recent]); const rounds = [];
  for (const m of L.mix) {
    if (m.q != null) { const q = P.levels[m.from].quant[m.q]; rounds.push({ ...q, kind: q.kind, from: m.from }); continue; }
    if (m.k === 'speed') { const items = shuffle(P.speed).slice(0, 8); rounds.push({ kind: 'speed', id: `speed-${items.map((x) => x.bars[0][0]).join('')}`.slice(0, 40), items }); continue; }
    const src = P.levels[m.from].pools;
    const key = m.loss ? 'callL' : m.k;
    const ok = (arr) => (arr || []).filter((x) => !blocked.has(x.id));
    let r = pickFrom(ok(src[key]), avoid);
    let kind = m.k;
    if (!r) { r = pickFrom(ok(src.call), avoid); kind = 'call'; } // a thin pool falls back to a call round
    if (!r) continue;
    avoid.add(r.id); avoid.add(`${r.sym}${r.at}`);
    rounds.push({ ...r, kind, from: m.from });
  }
  return rounds;
}

// ---------- what the player sees before answering ----------
function chartFor(r) {
  const fut = r.kind === 'spot' ? K.FUT_SPOT : K.FUT;
  const v = K.views(r.sym, r.tf, r.at, fut);
  const m = K.MARKETS[r.sym]; const sp = K.SPEC[r.sym];
  const views = { ...v.other, [r.tf]: v.past };
  return {
    chart: { name: m.name, tf: r.tf, tfs: K.TFSET[r.tf], dec: m.dec, date: new Date((r.at + K.TFS[r.tf]) * 1000).toISOString(), contract: sp.contract, chips: sp.chips, defLots: sp.def, freeze: v.past.length - 1, views, atr: r.atr },
    entry: v.past[v.past.length - 1][4], future: v.future,
  };
}
function question(r) {
  if (r.kind === 'speed') return { kind: 'speed', items: r.items.map((x) => ({ name: x.name, dec: x.dec, bars: x.bars })) };
  if (r.kind === 'calc' || r.kind === 'sim') {
    const viz = r.viz ? hideViz(r.viz) : null;
    return { kind: r.kind, q: r.q, options: r.options, viz, win: r.win, R: r.R, risk: r.risk };
  }
  const { chart } = chartFor(r);
  const out = { kind: r.kind, ...chart, rrMin: r.rrMin || 2, check: r.check || 'structure' };
  if (r.kind === 'spot') { out.q = r.q; out.pre = r.pre || []; }
  if (r.kind === 'stop') { out.dir = r.dir; out.target = r.book.target; }
  if (r.kind === 'skip') { out.pitch = { dir: r.pitch.dir, stop: r.pitch.stop, target: r.pitch.target, trader: r.pitch.trader }; }
  return out;
}
// quant pictures that would give the answer away are trimmed until the reveal
function hideViz(v) {
  if (v.t === 'scatter') return { ...v, r: null };
  if (v.t === 'bars') return { ...v, items: v.items.map(([l]) => [l, null]) };
  if (v.t === 'pairs') return { ...v, items: v.items.map(([l, a]) => [l, a, null]) };
  return v;
}

module.exports = { pools, levelInfo, levelList, draw, question, chartFor, TIERS, ORDER, BOSSES, tierOf, shuffle };
