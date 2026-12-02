'use strict';

// Chart School candles: reads the game's own candle files (data/market/<SYM>/
// m5.csv.gz), builds every timeframe from the 5-minute bars, and cuts the
// chart a player sees for one round. The build script (scripts/school-build.js)
// and the live server use this same code, so a round's bar indices always
// line up with the lesson drawn on it.

const fs = require('fs');
const zlib = require('zlib');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', '..', 'data', 'market');
const MARKETS = {
  XAUUSD: { name: 'Gold', pip: 0.1, unit: 'pips', dec: 2 },
  US30: { name: 'Dow Jones', pip: 1, unit: 'points', dec: 1 },
  NAS100: { name: 'NASDAQ 100', pip: 1, unit: 'points', dec: 1 },
  GER40: { name: 'DAX 40', pip: 1, unit: 'points', dec: 1 },
  EURUSD: { name: 'EUR/USD', pip: 0.0001, unit: 'pips', dec: 5 },
};
// lot sizes and contract values match server/instruments.js
const SPEC = {
  XAUUSD: { contract: 100, chips: [0.01, 0.05, 0.1, 0.5, 1], def: 0.1 },
  EURUSD: { contract: 100000, chips: [0.1, 0.5, 1, 2, 5], def: 1 },
  US30: { contract: 1, chips: [0.1, 0.5, 1, 2, 5], def: 1 },
  NAS100: { contract: 1, chips: [0.1, 0.5, 1, 2, 5], def: 1 },
  GER40: { contract: 1, chips: [0.1, 0.5, 1, 2, 5], def: 1 },
};
const TFS = { m5: 300, m15: 900, h1: 3600, h4: 14400, d1: 86400 };
const TFSET = { m5: ['m5', 'm15', 'h1', 'h4'], m15: ['m15', 'h1', 'h4', 'd1'], h1: ['m15', 'h1', 'h4', 'd1'], h4: ['h1', 'h4', 'd1'] };
const HIST = 150; // candles of history on the round's own timeframe
const OHIST = 120; // candles on the other timeframes
const FUT = 240; // candles after the decision (trades run until stop or target)
const FUT_SPOT = 30;

const r = (x, d) => Number(x.toFixed(d));
const pack = (bars, dec) => bars.map((x) => [x.t, r(x.o, dec), r(x.h, dec), r(x.l, dec), r(x.c, dec)]);

function readBars(sym) {
  const txt = zlib.gunzipSync(fs.readFileSync(path.join(DATA_DIR, sym, 'm5.csv.gz'))).toString();
  const out = [];
  for (const line of txt.split('\n').slice(1)) {
    const [t, o, h, l, c] = line.split(',').map(Number);
    if (!Number.isFinite(c) || h <= l) continue; // drop empty, no-trade bars
    out.push({ t, o, h, l, c });
  }
  out.sort((a, b) => a.t - b.t);
  return out;
}
function aggregate(bars, sec) {
  const out = []; let cur = null;
  for (const b of bars) {
    const k = Math.floor(b.t / sec) * sec;
    if (!cur || cur.t !== k) { cur = { t: k, o: b.o, h: b.h, l: b.l, c: b.c }; out.push(cur); } else { cur.h = Math.max(cur.h, b.h); cur.l = Math.min(cur.l, b.l); cur.c = b.c; }
  }
  return out;
}

let ALL = null;
// every market on every timeframe, loaded once
function load() {
  if (ALL) return ALL;
  ALL = {};
  for (const sym of Object.keys(MARKETS)) {
    const m5 = readBars(sym);
    ALL[sym] = { m5, m15: aggregate(m5, TFS.m15), h1: aggregate(m5, TFS.h1), h4: aggregate(m5, TFS.h4), d1: aggregate(m5, TFS.d1) };
  }
  return ALL;
}
// index of the bar that starts at time `at` (binary search)
function indexAt(bars, at) {
  let lo = 0; let hi = bars.length - 1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (bars[m].t === at) return m; if (bars[m].t < at) lo = m + 1; else hi = m - 1; }
  return -1;
}

function atr(b, n = 14) {
  const a = new Array(b.length).fill(0); let s = 0;
  for (let i = 0; i < b.length; i++) {
    const tr = i ? Math.max(b[i].h - b[i].l, Math.abs(b[i].h - b[i - 1].c), Math.abs(b[i].l - b[i - 1].c)) : b[i].h - b[i].l;
    s = i < n ? s + tr : s - s / n + tr;
    a[i] = i < n ? s / (i + 1) : s / n;
  }
  return a;
}

// The chart for one round: the round's own timeframe carries HIST candles up
// to the decision plus `fut` candles after it; other timeframes stop at the
// decision (their last candle is built from 5-minute bars, so nothing leaks).
function views(sym, tf, at, fut) {
  const all = load(); const bars = all[sym][tf];
  const t = indexAt(bars, at); if (t < 0) throw new Error(`school: no ${sym} ${tf} bar at ${at}`);
  const T = bars[t].t + TFS[tf]; const m5 = all[sym].m5; const dec = MARKETS[sym].dec;
  let end = indexAt(m5, T); if (end < 0) { end = m5.findIndex((x) => x.t >= T); if (end < 0) end = m5.length; }
  const out = {};
  for (const k of TFSET[tf]) {
    if (k === tf) continue;
    const src = all[sym][k];
    const past = [];
    for (let i = src.length - 1; i >= 0 && past.length < OHIST + 1; i--) if (src[i].t + TFS[k] <= T) past.unshift(src[i]);
    const openStart = Math.floor(T / TFS[k]) * TFS[k];
    const part = m5.slice(Math.max(0, end - 400), end).filter((x) => x.t >= openStart);
    if (k !== 'm5' && part.length && (!past.length || past[past.length - 1].t < openStart)) past.push({ t: openStart, o: part[0].o, h: Math.max(...part.map((x) => x.h)), l: Math.min(...part.map((x) => x.l)), c: part[part.length - 1].c });
    out[k] = pack(past.slice(-OHIST), dec);
  }
  const from = t - HIST + 1;
  return { from, t, past: pack(bars.slice(from, t + 1), dec), future: pack(bars.slice(t + 1, Math.min(bars.length, t + 1 + fut)), dec), other: out };
}

// Walk a trade forward: which of stop or target comes first (a candle that
// touches both counts as the stop, the cautious reading).
function walk(future, dir, entry, stop, tgt) {
  for (let j = 0; j < future.length; j++) {
    const [, , h, l] = future[j];
    if (dir > 0 ? l <= stop : h >= stop) return { how: 'stop', at: j + 1, price: stop };
    if (dir > 0 ? h >= tgt : l <= tgt) return { how: 'target', at: j + 1, price: tgt };
  }
  const last = future[future.length - 1];
  return { how: 'time', at: future.length, price: last ? last[4] : entry };
}

module.exports = { MARKETS, SPEC, TFS, TFSET, HIST, OHIST, FUT, FUT_SPOT, r, pack, readBars, aggregate, load, indexAt, atr, views, walk };
