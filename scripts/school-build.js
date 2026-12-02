'use strict';

// Chart School pool builder. Finds real textbook setups in the game's candle
// files (data/market), checks them (trendlines must fit the candles, order
// blocks must be the opposite colour), backtests every rule, and writes small
// round specs to data/school/pools.json.gz. The server rebuilds each chart
// from the same candles at play time, so specs carry no price arrays.
//   npm run school:build
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const K = require('../server/school/candles');

const { TFS, TFSET, SPEC, HIST, FUT } = K;
const MINF = 60;
const all = K.load();

// swings: k bars each side; a swing at i is only known at i + k
function swings(b, k = 3) {
  const out = [];
  for (let i = k; i < b.length - k; i++) {
    let hi = true; let lo = true;
    for (let j = 1; j <= k; j++) {
      if (!(b[i].h > b[i - j].h && b[i].h >= b[i + j].h)) hi = false;
      if (!(b[i].l < b[i - j].l && b[i].l <= b[i + j].l)) lo = false;
    }
    if (hi) out.push({ i, p: b[i].h, kind: 'H', known: i + k });
    if (lo) out.push({ i, p: b[i].l, kind: 'L', known: i + k });
  }
  return out;
}
function labelSwings(sw) {
  let lastH = null; let lastL = null;
  return sw.map((s) => {
    let label = s.kind === 'H' ? 'H' : 'L';
    if (s.kind === 'H') { if (lastH) label = s.p > lastH.p ? 'HH' : 'LH'; lastH = s; } else { if (lastL) label = s.p > lastL.p ? 'HL' : 'LL'; lastL = s; }
    return { ...s, label };
  });
}
function knownSwings(sw, t) { return sw.filter((s) => s.known <= t); }
function trendAt(sw, t) {
  const ks = knownSwings(sw, t);
  const H = ks.filter((s) => s.kind === 'H').slice(-2);
  const L = ks.filter((s) => s.kind === 'L').slice(-2);
  if (H.length < 2 || L.length < 2) return 0;
  if (H[1].p > H[0].p && L[1].p > L[0].p) return 1;
  if (H[1].p < H[0].p && L[1].p < L[0].p) return -1;
  return 0;
}
function structureBreaks(b, sw) {
  const out = [];
  const used = new Set();
  for (let t = 10; t < b.length; t++) {
    const ks = knownSwings(sw, t - 1);
    const lh = ks.filter((s) => s.kind === 'H').pop();
    const ll = ks.filter((s) => s.kind === 'L').pop();
    const tr = trendAt(sw, t - 1);
    if (lh && !used.has(`H${lh.i}`) && b[t].c > lh.p) { used.add(`H${lh.i}`); out.push({ t, dir: 1, from: lh.i, price: lh.p, type: tr === -1 ? 'CHoCH' : 'BOS' }); }
    if (ll && !used.has(`L${ll.i}`) && b[t].c < ll.p) { used.add(`L${ll.i}`); out.push({ t, dir: -1, from: ll.i, price: ll.p, type: tr === 1 ? 'CHoCH' : 'BOS' }); }
  }
  return out;
}
function orderBlock(b, sw, brk) {
  const legStart = [...sw].filter((s) => s.kind === (brk.dir > 0 ? 'L' : 'H') && s.i < brk.t).pop();
  if (!legStart) return null;
  for (let i = brk.t; i >= Math.max(legStart.i - 2, 0); i--) {
    const opp = brk.dir > 0 ? b[i].c < b[i].o : b[i].c > b[i].o;
    if (opp && i <= legStart.i + 2) return brk.dir > 0 ? { i, lo: b[i].l, hi: Math.max(b[i].o, b[i].c), dir: 1 } : { i, lo: Math.min(b[i].o, b[i].c), hi: b[i].h, dir: -1 };
  }
  const i = legStart.i;
  return brk.dir > 0 ? { i, lo: b[i].l, hi: Math.max(b[i].o, b[i].c), dir: 1 } : { i, lo: Math.min(b[i].o, b[i].c), hi: b[i].h, dir: -1 };
}
function fvgs(b, a) {
  const out = [];
  for (let k = 1; k < b.length - 1; k++) {
    if (b[k + 1].l > b[k - 1].h && b[k + 1].l - b[k - 1].h > a[k] * 0.35) out.push({ k, lo: b[k - 1].h, hi: b[k + 1].l, dir: 1 });
    if (b[k + 1].h < b[k - 1].l && b[k - 1].l - b[k + 1].h > a[k] * 0.35) out.push({ k, lo: b[k + 1].h, hi: b[k - 1].l, dir: -1 });
  }
  return out;
}

function candidates(sym, tf, b) {
  const a = K.atr(b);
  const sw = labelSwings(swings(b, 3));
  return { b, a, sw, brks: structureBreaks(b, sw), gaps: fvgs(b, a) };
}
const S = { ...K, swings, labelSwings, trendAt, orderBlock, candidates };

// ---------- indicators ----------
const sma = (b, n) => b.map((_, i) => (i < n - 1 ? null : b.slice(i - n + 1, i + 1).reduce((s, x) => s + x.c, 0) / n));
const sd = (b, n, m) => b.map((_, i) => (m[i] == null ? null : Math.sqrt(b.slice(i - n + 1, i + 1).reduce((s, x) => s + (x.c - m[i]) ** 2, 0) / n)));
const ema = (b, n) => { const k = 2 / (n + 1); const out = []; let e = b[0].c; for (let i = 0; i < b.length; i++) { e = i ? b[i].c * k + e * (1 - k) : e; out.push(i < n ? null : e); } return out; };
const er = (b, t, n = 30) => { let path = 0; for (let i = t - n + 1; i <= t; i++) path += Math.abs(b[i].c - b[i - 1].c); return path ? Math.abs(b[t].c - b[t - n].c) / path : 0; };

const ctxCache = {};
function ctx(sym, tf) {
  const k = `${sym}:${tf}`;
  if (ctxCache[k]) return ctxCache[k];
  const b = all[sym][tf];
  const a = S.atr(b);
  const sw = S.labelSwings(S.swings(b, 3));
  const c = S.candidates(sym, tf, b);
  const m20 = sma(b, 20);
  ctxCache[k] = { sym, tf, b, a, sw, brks: c.brks, gaps: c.gaps, m20, s20: sd(b, 20, m20), e9: ema(b, 9), e20: ema(b, 20), e21: ema(b, 21), e50: ema(b, 50) };
  return ctxCache[k];
}
const ok = (C, t) => t > HIST + 30 && t < C.b.length - MINF && C.b[t].t - 150 * 86400 > all[C.sym].m5[0].t;
const lowest = (b, a, z, k) => Math.min(...b.slice(Math.max(0, a), z + 1).map((x) => x[k]));
const highest = (b, a, z, k) => Math.max(...b.slice(Math.max(0, a), z + 1).map((x) => x[k]));
// a trendline is only valid if no candle cut through it between the anchors and now
function holds(b, a, i1, i2, line, side, tol) { for (let i = i1; i <= i2; i++) { if (side > 0 ? b[i].l < line(i) - a[i] * tol : b[i].h > line(i) + a[i] * tol) return false; } return true; }

function sim(C, t, dir, stop, tgt) {
  const { b } = C; const entry = b[t].c; const risk = Math.abs(entry - stop);
  const end = Math.min(b.length - 1, t + FUT);
  for (let j = t + 1; j <= end; j++) {
    const x = b[j];
    if (dir > 0 ? x.l <= stop : x.h >= stop) return { how: 'stop', at: j - t, R: -1 };
    if (dir > 0 ? x.h >= tgt : x.l <= tgt) return { how: 'target', at: j - t, R: Math.abs(tgt - entry) / risk };
  }
  return { how: 'time', at: end - t, R: ((b[end].c - entry) * dir) / risk };
}

// the chart window starts HIST - 1 candles before the decision (candles.js uses the same)
function views(C, t) { return { from: t - HIST + 1 }; }
const fmt = (sym, p) => Number(p).toLocaleString('en-US', { minimumFractionDigits: S.MARKETS[sym].dec > 2 ? 4 : S.MARKETS[sym].dec, maximumFractionDigits: S.MARKETS[sym].dec > 2 ? 5 : S.MARKETS[sym].dec });
const dist = (sym, d) => { const m = S.MARKETS[sym]; return m.pip < 1 ? `${(Math.abs(d) / m.pip).toFixed(0)} ${m.unit}` : `${Math.abs(d).toFixed(1)} points`; };
const lineVals = (arr, from, to, dec) => arr.slice(from, to + 1).map((v) => (v == null ? null : S.r(v, dec + 1)));

function round(c, L) {
  const C = c.C; const t = c.t; const tfs = TFSET[C.tf];
  const v = views(C, t, tfs);
  const m = S.MARKETS[C.sym];
  const entry = C.b[t].c; const tgt = c.tgt != null ? c.tgt : entry + c.dir * 2 * Math.abs(entry - c.stop);
  const res = sim(C, t, c.dir, c.stop, tgt);
  const rel = (i) => i - v.from;
  return {
    id: `${L.id}-${C.sym}-${C.tf}-${C.b[t].t}`, sym: C.sym, tf: C.tf, at: C.b[t].t, fut: FUT, dir: c.dir, atr: S.r(C.a[t], m.dec + 1),
    rrMin: L.rrMin || 2, check: L.check || 'structure',
    book: { entry: S.r(entry, m.dec), stop: S.r(c.stop, m.dec), target: S.r(tgt, m.dec), how: res.how, at: res.at, R: S.r(res.R, 2) },
    steps: L.steps(C, c, rel, v.from),
  };
}

// =====================================================================
// Detectors (each returns {t, dir, stop, tgt?, ...})
// =====================================================================
const D = {};

// 1 candles
D.candles = (C) => {
  const { b, a } = C; const out = [];
  for (let t = HIST + 30; t < b.length - MINF; t++) {
    if (!ok(C, t)) continue;
    const x = b[t]; const p = b[t - 1]; const rng = x.h - x.l; const body = Math.abs(x.c - x.o);
    for (const dir of [1, -1]) {
      const lo20 = lowest(b, t - 20, t, 'l'); const hi20 = highest(b, t - 20, t, 'h');
      const extreme = dir > 0 ? Math.min(x.l, p.l) <= lo20 + 1e-9 : Math.max(x.h, p.h) >= hi20 - 1e-9;
      if (!extreme) continue;
      const fell = dir > 0 ? highest(b, t - 14, t - 3, 'h') - x.l : x.h - lowest(b, t - 14, t - 3, 'l');
      if (fell < a[t] * 3) continue;
      const wick = dir > 0 ? Math.min(x.o, x.c) - x.l : x.h - Math.max(x.o, x.c);
      const pin = wick >= rng * 0.58 && rng >= a[t] * 1.15 && (dir > 0 ? x.c - x.l >= rng * 0.6 : x.h - x.c >= rng * 0.6);
      const eng = (dir > 0 ? x.c > x.o && p.c < p.o && x.c >= p.o && x.o <= p.c : x.c < x.o && p.c > p.o && x.c <= p.o && x.o >= p.c) && body >= a[t] && Math.abs(p.c - p.o) >= a[t] * 0.35;
      if (!pin && !eng) continue;
      const ext = dir > 0 ? Math.min(x.l, p.l) : Math.max(x.h, p.h);
      let legI = t - 3; for (let k = t - 14; k <= t - 3; k++) if (dir > 0 ? b[k].h > b[legI].h : b[k].l < b[legI].l) legI = k;
      out.push({ t, dir, stop: ext - dir * a[t] * 0.15, kind: pin ? 'pin' : 'engulf', ext, legI });
    }
  }
  return out;
};
const S_candles = (C, c, rel) => { const { b } = C; const x = b[c.t]; const up = c.dir > 0; return [
  { cap: up ? 'Price had been falling hard into this area. Sellers were in control.' : 'Price had been rising hard into this area. Buyers were in control.', ann: [{ t: 'leg', i1: rel(c.legI), p1: up ? b[c.legI].h : b[c.legI].l, i2: rel(c.t), p2: up ? x.l : x.h, col: up ? 'crush' : 'spike' }] },
  c.kind === 'pin'
    ? { cap: up ? 'Then a pin bar: a candle with a long lower wick that closed near its top. Sellers pushed price down, buyers threw it back up.' : 'Then a pin bar: a candle with a long upper wick that closed near its bottom. Buyers pushed price up, sellers threw it back down.', ann: [{ t: 'circle', i: rel(c.t), p: up ? x.l : x.h, label: 'Pin bar' }] }
    : { cap: up ? 'Then a bullish engulfing candle: a green body that swallows the whole red body before it. Buyers just took over.' : 'Then a bearish engulfing candle: a red body that swallows the whole green body before it. Sellers just took over.', ann: [{ t: 'boxN', i: rel(c.t - 1), n: 2, label: up ? 'Bullish engulfing' : 'Bearish engulfing' }] },
  { cap: up ? 'The low of that move is the line buyers defended. If price goes below it, the idea is wrong. That is where the stop loss goes.' : 'The high of that move is the line sellers defended. If price goes above it, the idea is wrong. That is where the stop loss goes.', ann: [{ t: 'level', i: rel(c.t - 1), p: c.ext, label: up ? 'Defended low' : 'Defended high', col: 'gold' }] },
  { cap: `Textbook trade: ${up ? 'buy' : 'sell'}, stop loss just ${up ? 'under' : 'over'} the ${c.kind === 'pin' ? 'wick' : 'two candles'}, take profit at twice the risk (2R).`, ann: [{ t: 'idea' }] },
]; };

// 2 trend pullback to trendline
D.trend = (C) => {
  const { b, a, sw } = C; const out = [];
  for (const kind of ['L', 'H']) {
    const ps = sw.filter((s) => s.kind === kind); const up = kind === 'L';
    for (let j = 1; j < ps.length; j++) {
      const p1 = ps[j - 1]; const p2 = ps[j];
      if (p2.i - p1.i < 8 || p2.i - p1.i > 60 || (up ? p2.p <= p1.p : p2.p >= p1.p)) continue;
      const sl = (p2.p - p1.p) / (p2.i - p1.i); const line = (i) => p1.p + sl * (i - p1.i);
      for (let t = p2.known + 4; t < Math.min(b.length - MINF, p2.i + 50); t++) {
        if (up ? b[t].c < line(t) : b[t].c > line(t)) break;
        const touch = Math.abs((up ? b[t].l : b[t].h) - line(t)) <= a[t] * 0.3;
        if (!touch || !(up ? b[t].c > b[t].o : b[t].c < b[t].o) || !ok(C, t)) continue;
        if (S.trendAt(sw, t) !== (up ? 1 : -1)) break;
        const ks = sw.filter((s) => s.known <= t && s.i > p1.i - 25 && s.i < t);
        if (ks.filter((s) => s.kind === (up ? 'H' : 'L')).length < 2) break;
        if (!holds(b, a, p1.i, t, line, up ? 1 : -1, 0.15)) break;
        out.push({ t, dir: up ? 1 : -1, stop: (up ? lowest(b, t - 2, t, 'l') : highest(b, t - 2, t, 'h')) - (up ? 1 : -1) * a[t] * 0.25, tl: { i1: p1.i, p1: p1.p, i2: p2.i, p2: p2.p }, sws: ks.filter((s) => s.label.length === 2) });
        break;
      }
    }
  }
  return out;
};
const S_trend = (C, c, rel) => { const up = c.dir > 0; const { b } = C; return [
  { cap: up ? 'Mark the swings. Each swing high is higher than the last (HH = higher high), and each swing low is higher too (HL = higher low).' : 'Mark the swings. Each swing high is lower than the last (LH = lower high), and each swing low is lower too (LL = lower low).', ann: c.sws.filter((s) => s.i >= c.t - 140).map((s) => ({ t: 'swing', i: rel(s.i), p: s.p, label: s.label, kind: s.kind })) },
  { cap: up ? 'Higher highs plus higher lows = an uptrend. Buyers keep paying more.' : 'Lower highs plus lower lows = a downtrend. Sellers keep accepting less.', ann: [{ t: 'arrow', i1: rel(c.tl.i1), p1: c.tl.p1, i2: rel(c.t), p2: up ? b[c.t].h : b[c.t].l, col: up ? 'spike' : 'crush', label: up ? 'Uptrend' : 'Downtrend' }] },
  { cap: up ? 'Join two higher lows with a straight line. That is a trendline: a rising floor.' : 'Join two lower highs with a straight line. That is a trendline: a falling ceiling.', ann: [{ t: 'trendline', i1: rel(c.tl.i1), p1: c.tl.p1, i2: rel(c.tl.i2), p2: c.tl.p2 }] },
  { cap: up ? 'Price pulled back to the line (a pullback) and printed a green candle. Buyers stepped in again.' : 'Price bounced back to the line (a pullback) and printed a red candle. Sellers stepped in again.', ann: [{ t: 'circle', i: rel(c.t), p: up ? b[c.t].l : b[c.t].h, label: 'Pullback' }] },
  { cap: `Trade with the trend: ${up ? 'buy' : 'sell'}, stop loss beyond the pullback, take profit at 2R.`, ann: [{ t: 'idea' }] },
]; };

// 3 support / resistance
D.sr = (C) => {
  const { b, a, sw } = C; const out = [];
  for (let t = HIST + 30; t < b.length - MINF; t++) {
    if (!ok(C, t)) continue;
    const ks = sw.filter((s) => s.known <= t && s.i > t - 130 && s.i < t - 4); const tol = a[t] * 0.4;
    for (const s of ks) {
      const near = ks.filter((x) => Math.abs(x.p - s.p) <= tol);
      if (near.length < 2 || near[0] !== s) continue;
      const lvl = near.reduce((x, y) => x + y.p, 0) / near.length;
      if (Math.max(...near.map((x) => x.i)) - Math.min(...near.map((x) => x.i)) < 20) continue;
      for (const dir of [1, -1]) {
        const x = b[t];
        const tag = dir > 0 ? x.l <= lvl + a[t] * 0.2 && x.l >= lvl - a[t] * 0.5 && x.c > lvl && x.c > x.o : x.h >= lvl - a[t] * 0.2 && x.h <= lvl + a[t] * 0.5 && x.c < lvl && x.c < x.o;
        if (!tag || !(dir > 0 ? b[t - 6].c > lvl + a[t] * 1.2 : b[t - 6].c < lvl - a[t] * 1.2)) continue;
        const first = Math.min(...near.map((y) => y.i));
        const sides = b.slice(first, t).map((y) => Math.sign(y.c - lvl));
        const flip = sides.some((sd2) => sd2 === -dir);
        const stop = (dir > 0 ? Math.min(x.l, lvl - tol) : Math.max(x.h, lvl + tol)) - dir * a[t] * 0.2;
        const touches = near.map((y) => ({ i: y.i, p: y.p }));
        if (!flip && near.every((y) => y.kind === (dir > 0 ? 'L' : 'H'))) out.push({ t, dir, stop, lvl, touches, kind: 'bounce' });
        if (flip && near.every((y) => y.kind === (dir > 0 ? 'H' : 'L'))) {
          const lastOther = sides.lastIndexOf(-dir); const pre = sides.slice(0, lastOther + 1);
          if (sides.indexOf(dir) > lastOther && pre.filter((v) => v === -dir).length >= pre.length * 0.85 && lastOther < sides.length - 6) out.push({ t, dir, stop, lvl, touches, kind: 'flip', brk: first + lastOther + 1 });
        }
      }
    }
  }
  return out;
};
const S_sr = (C, c, rel) => { const up = c.dir > 0; const { b } = C; const name = c.kind === 'flip' ? (up ? 'old resistance' : 'old support') : up ? 'support' : 'resistance'; const s = [
  { cap: c.kind === 'flip' ? `This price stopped the market ${c.touches.length} times before, from the other side.` : `This price has stopped the market ${c.touches.length} times before. Markets remember prices where they turned.`, ann: [{ t: 'level', i: rel(c.touches[0].i), p: c.lvl, label: c.kind === 'flip' ? (up ? 'Resistance' : 'Support') : up ? 'Support' : 'Resistance', col: 'gold' }, ...c.touches.map((x) => ({ t: 'circle', i: rel(x.i), p: x.p }))] },
  c.kind === 'flip' ? { cap: up ? 'Then buyers broke through it. Once broken, old resistance often becomes new support. That is called a flip.' : 'Then sellers broke through it. Once broken, old support often becomes new resistance. That is called a flip.', ann: [{ t: 'circle', i: rel(c.brk), p: b[c.brk].c, label: 'Break' }] }
    : { cap: up ? 'Support is a floor: every time price fell to it, buyers showed up.' : 'Resistance is a ceiling: every time price rose to it, sellers showed up.', ann: [] },
  { cap: up ? `Now price is back on ${name} (a retest) and closed green off it.` : `Now price is back at ${name} (a retest) and closed red off it.`, ann: [{ t: 'circle', i: rel(c.t), p: up ? b[c.t].l : b[c.t].h, label: 'Retest' }] },
  { cap: `Textbook trade: ${up ? 'buy' : 'sell'} the ${c.kind === 'flip' ? 'retest' : 'bounce'}, stop loss on the far side of the level, take profit at 2R.`, ann: [{ t: 'idea' }] },
]; return s; };

// 4 trendline break and retest
D.tlbreak = (C) => {
  const { b, a, sw } = C; const out = [];
  for (const kind of ['H', 'L']) {
    const ps = sw.filter((s) => s.kind === kind); const dir = kind === 'H' ? 1 : -1; // break of a falling ceiling = buy
    for (let j = 1; j < ps.length; j++) {
      const p1 = ps[j - 1]; const p2 = ps[j];
      if (p2.i - p1.i < 8 || p2.i - p1.i > 70 || (dir > 0 ? p2.p >= p1.p : p2.p <= p1.p)) continue;
      const sl = (p2.p - p1.p) / (p2.i - p1.i); const line = (i) => p1.p + sl * (i - p1.i);
      let tb = -1;
      for (let t = p2.known; t < Math.min(b.length - MINF, p2.i + 60); t++) {
        const beyond = dir > 0 ? b[t].c > line(t) + a[t] * 0.2 : b[t].c < line(t) - a[t] * 0.2;
        if (beyond) { tb = t; break; }
        if (dir > 0 ? b[t].h > line(t) + a[t] * 0.5 : b[t].l < line(t) - a[t] * 0.5) break;
      }
      if (tb < 0) continue;
      if (!holds(b, a, p1.i, tb - 1, line, dir > 0 ? -1 : 1, 0.15)) continue;
      for (let t = tb + 2; t < Math.min(b.length - MINF, tb + 20); t++) {
        const lv = line(t);
        if (dir > 0 ? b[t].c < lv - a[t] * 0.3 : b[t].c > lv + a[t] * 0.3) break;
        const near = dir > 0 ? b[t].l <= lv + a[t] * 0.35 : b[t].h >= lv - a[t] * 0.35;
        if (near && (dir > 0 ? b[t].c > b[t].o : b[t].c < b[t].o) && ok(C, t)) { out.push({ t, dir, stop: (dir > 0 ? Math.min(lowest(b, t - 2, t, 'l'), lv) : Math.max(highest(b, t - 2, t, 'h'), lv)) - dir * a[t] * 0.3, tl: { i1: p1.i, p1: p1.p, i2: p2.i, p2: p2.p }, tb }); break; }
      }
    }
  }
  return out;
};
const S_tlbreak = (C, c, rel) => { const up = c.dir > 0; const { b } = C; return [
  { cap: up ? 'Join the falling swing highs. This trendline was the ceiling of the downtrend: sellers kept selling every rally into it.' : 'Join the rising swing lows. This trendline was the floor of the uptrend: buyers kept buying every dip into it.', ann: [{ t: 'trendline', i1: rel(c.tl.i1), p1: c.tl.p1, i2: rel(c.tl.i2), p2: c.tl.p2 }] },
  { cap: up ? 'Then a candle closed clearly above the line. That is a trendline break: the sellers lost their grip.' : 'Then a candle closed clearly below the line. That is a trendline break: the buyers lost their grip.', ann: [{ t: 'circle', i: rel(c.tb), p: b[c.tb].c, label: 'Break' }] },
  { cap: up ? 'Price came back to test the line from above (a retest) and held. The old ceiling is acting as a floor.' : 'Price came back to test the line from below (a retest) and held. The old floor is acting as a ceiling.', ann: [{ t: 'circle', i: rel(c.t), p: up ? b[c.t].l : b[c.t].h, label: 'Retest' }] },
  { cap: `Textbook trade: ${up ? 'buy' : 'sell'} the retest, stop loss back on the wrong side of the line, take profit at 2R.`, ann: [{ t: 'idea' }] },
]; };

// 5 double top / double bottom
D.double = (C) => {
  const { b, a, sw } = C; const out = [];
  for (const kind of ['L', 'H']) {
    const ps = sw.filter((s) => s.kind === kind); const dir = kind === 'L' ? 1 : -1;
    for (let j = 1; j < ps.length; j++) {
      const p1 = ps[j - 1]; const p2 = ps[j];
      if (p2.i - p1.i < 10 || p2.i - p1.i > 70 || Math.abs(p1.p - p2.p) > a[p2.i] * 0.6) continue;
      const neckI = (() => { let k = p1.i; for (let i = p1.i; i <= p2.i; i++) if (dir > 0 ? b[i].h > b[k].h : b[i].l < b[k].l) k = i; return k; })();
      const neck = dir > 0 ? b[neckI].h : b[neckI].l; const height = Math.abs(neck - (dir > 0 ? Math.min(p1.p, p2.p) : Math.max(p1.p, p2.p)));
      if (height < a[p2.i] * 2) continue;
      // the trend before the first bottom should be the other way
      const before = b[Math.max(0, p1.i - 25)].c;
      if (dir > 0 ? before < p1.p + height * 0.6 : before > p1.p - height * 0.6) continue;
      for (let t = p2.known; t < Math.min(b.length - MINF, p2.i + 30); t++) {
        if (dir > 0 ? b[t].l < Math.min(p1.p, p2.p) : b[t].h > Math.max(p1.p, p2.p)) break;
        if (dir > 0 ? b[t].c > neck : b[t].c < neck) {
          if (!ok(C, t)) break;
          out.push({ t, dir, stop: neck - dir * height * 0.5, tgt: neck + dir * height, p1, p2, neck, neckI, height });
          break;
        }
      }
    }
  }
  return out;
};
const S_double = (C, c, rel) => { const up = c.dir > 0; return [
  { cap: up ? 'After a fall, price made a low and bounced. That is the first bottom.' : 'After a rise, price made a high and dropped. That is the first top.', ann: [{ t: 'circle', i: rel(c.p1.i), p: c.p1.p, label: up ? 'Bottom 1' : 'Top 1' }] },
  { cap: up ? 'Sellers pushed back down but could not make a lower low. Two bottoms at about the same price: a double bottom, shaped like a W.' : 'Buyers pushed back up but could not make a higher high. Two tops at about the same price: a double top, shaped like an M.', ann: [{ t: 'circle', i: rel(c.p2.i), p: c.p2.p, label: up ? 'Bottom 2' : 'Top 2' }] },
  { cap: up ? 'The high between the two bottoms is the neckline. The pattern only counts once price closes above it.' : 'The low between the two tops is the neckline. The pattern only counts once price closes below it.', ann: [{ t: 'level', i: rel(c.neckI), p: c.neck, label: 'Neckline', col: 'link' }] },
  { cap: up ? 'This candle closed above the neckline: the double bottom is confirmed.' : 'This candle closed below the neckline: the double top is confirmed.', ann: [{ t: 'circle', i: rel(c.t), p: C.b[c.t].c, label: 'Confirmed' }] },
  { cap: `Textbook trade: ${up ? 'buy' : 'sell'} the break. Take profit = the pattern's height measured from the neckline (the measured move). Stop loss halfway back into the pattern.`, ann: [{ t: 'idea' }] },
]; };

// 6 market structure: change of character then the pullback
D.choch = (C) => {
  const { b, a, sw, brks } = C; const out = [];
  for (const k of brks.filter((x) => x.type === 'CHoCH')) {
    const dir = k.dir;
    const originI = (() => { let m = k.from; for (let i = k.from; i <= k.t; i++) if (dir > 0 ? b[i].l < b[m].l : b[i].h > b[m].h) m = i; return m; })();
    const origin = dir > 0 ? b[originI].l : b[originI].h;
    let peak = dir > 0 ? b[k.t].h : b[k.t].l;
    for (let t = k.t + 1; t < Math.min(b.length - MINF, k.t + 35); t++) {
      if (dir > 0 ? b[t].l < origin : b[t].h > origin) break;
      if (dir > 0 ? b[t].h > peak : b[t].l < peak) { peak = dir > 0 ? b[t].h : b[t].l; continue; }
      const retr = Math.abs(peak - (dir > 0 ? b[t].l : b[t].h)) / Math.abs(peak - origin);
      if (retr >= 0.45 && retr <= 0.85 && (dir > 0 ? b[t].c > b[t].o : b[t].c < b[t].o) && ok(C, t)) {
        out.push({ t, dir, stop: origin - dir * a[t] * 0.2, k, originI, origin, sws: sw.filter((s) => s.known <= k.t && s.i > k.t - 90 && s.label.length === 2) });
        break;
      }
    }
  }
  return out;
};
const S_choch = (C, c, rel) => { const up = c.dir > 0; return [
  { cap: up ? 'Read the structure first. Lower highs (LH) and lower lows (LL): the market was in a downtrend.' : 'Read the structure first. Higher highs (HH) and higher lows (HL): the market was in an uptrend.', ann: c.sws.map((s) => ({ t: 'swing', i: rel(s.i), p: s.p, label: s.label, kind: s.kind })) },
  { cap: up ? 'Then price closed above the last lower high. The first break against the trend is a change of character (CHoCH): the downtrend just broke.' : 'Then price closed below the last higher low. The first break against the trend is a change of character (CHoCH): the uptrend just broke.', ann: [{ t: 'break', i1: rel(c.k.from), i2: rel(c.k.t), p: c.k.price, label: 'CHoCH', dir: c.dir }] },
  { cap: up ? 'Do not chase the breakout candle. Wait for price to pull back, here about half of the new move up.' : 'Do not chase the breakout candle. Wait for price to pull back, here about half of the new move down.', ann: [{ t: 'circle', i: rel(c.t), p: up ? C.b[c.t].l : C.b[c.t].h, label: 'Pullback' }] },
  { cap: `Textbook trade: ${up ? 'buy' : 'sell'} the pullback, stop loss beyond the ${up ? 'low' : 'high'} the move started from, take profit at 2R.`, ann: [{ t: 'level', i: rel(c.originI), p: c.origin, label: up ? 'Move started here' : 'Move started here', col: 'gold' }, { t: 'idea' }] },
]; };

// 7 supply and demand: fresh zone, first return
D.sd = (C) => {
  const { b, a } = C; const out = [];
  for (let k = HIST; k < b.length - MINF - 10; k++) {
    for (const dir of [1, -1]) {
      const mv = (b[k + 2].c - b[k].o) * dir;
      if (mv < a[k] * 2.5) continue;
      if (![0, 1, 2].every((j) => (b[k + j].c - b[k + j].o) * dir > 0)) continue;
      const base = b[k - 1]; if (base.h - base.l > a[k] * 1.5) continue;
      const zone = { lo: base.l, hi: base.h };
      for (let t = k + 6; t < Math.min(b.length - MINF, k + 90); t++) {
        const touch = dir > 0 ? b[t].l <= zone.hi : b[t].h >= zone.lo;
        if (!touch) continue;
        if (dir > 0 ? b[t].c < zone.lo : b[t].c > zone.hi) break;
        if (ok(C, t) && (dir > 0 ? b[t].c > b[t].o : b[t].c < b[t].o)) out.push({ t, dir, stop: (dir > 0 ? zone.lo : zone.hi) - dir * a[t] * 0.25, zone, k });
        break;
      }
    }
  }
  return out;
};
const S_sd = (C, c, rel) => { const up = c.dir > 0; const { b } = C; return [
  { cap: up ? 'Look for an explosive move: three strong green candles in a row. Buyers suddenly overwhelmed sellers.' : 'Look for an explosive move: three strong red candles in a row. Sellers suddenly overwhelmed buyers.', ann: [{ t: 'leg', i1: rel(c.k), p1: b[c.k].o, i2: rel(c.k + 2), p2: b[c.k + 2].c, col: up ? 'spike' : 'crush' }] },
  { cap: up ? 'The small candle right before it is the base. Its range is a demand zone: big buy orders were filled there, and some may still be waiting.' : 'The small candle right before it is the base. Its range is a supply zone: big sell orders were filled there, and some may still be waiting.', ann: [{ t: 'zone', z: up ? 'demand' : 'supply', i: rel(c.k - 1), lo: c.zone.lo, hi: c.zone.hi, name: up ? 'Demand zone' : 'Supply zone' }] },
  { cap: 'Price had not been back since, so the zone is fresh. Fresh zones are the ones traders watch; once a zone is revisited a few times, it weakens.', ann: [] },
  { cap: up ? 'Now price returns into the zone for the first time and closes green.' : 'Now price returns into the zone for the first time and closes red.', ann: [{ t: 'circle', i: rel(c.t), p: up ? b[c.t].l : b[c.t].h, label: 'First return' }] },
  { cap: `Textbook trade: ${up ? 'buy' : 'sell'}, stop loss just beyond the zone, take profit at 2R.`, ann: [{ t: 'idea' }] },
]; };

// 8 fair value gaps
D.fvg = (C) => {
  const { b, a, sw, gaps } = C; const out = [];
  for (const g of gaps) {
    if (S.trendAt(sw, g.k + 1) !== g.dir) continue;
    for (let t = g.k + 3; t < Math.min(b.length - MINF, g.k + 30); t++) {
      if (!(g.dir > 0 ? b[t].l <= g.hi : b[t].h >= g.lo)) continue;
      if (g.dir > 0 ? b[t].c < g.lo : b[t].c > g.hi) break;
      if (ok(C, t)) out.push({ t, dir: g.dir, stop: (g.dir > 0 ? b[g.k - 1].l : b[g.k - 1].h) - g.dir * a[t] * 0.15, g });
      break;
    }
  }
  return out;
};
const S_fvg = (C, c, rel) => { const up = c.dir > 0; const g = c.g; return [
  { cap: up ? 'Look at these three candles. The big middle candle moved so fast that the first candle\'s high and the third candle\'s low never overlapped.' : 'Look at these three candles. The big middle candle moved so fast that the first candle\'s low and the third candle\'s high never overlapped.', ann: [{ t: 'boxN', i: rel(g.k - 1), n: 3, label: '3 candles' }] },
  { cap: 'That empty space is a fair value gap (FVG), also called an imbalance: price moved through it with orders on one side only.', ann: [{ t: 'zone', z: up ? 'demand' : 'supply', i: rel(g.k - 1), lo: g.lo, hi: g.hi, name: 'FVG' }] },
  { cap: up ? 'Price often comes back to fill part of a gap. In an uptrend, a gap below price can act like a magnet and then a floor.' : 'Price often comes back to fill part of a gap. In a downtrend, a gap above price can act like a magnet and then a ceiling.', ann: [{ t: 'circle', i: rel(c.t), p: up ? C.b[c.t].l : C.b[c.t].h, label: 'Back in the gap' }] },
  { cap: `Textbook trade: ${up ? 'buy' : 'sell'} in the gap, stop loss beyond the first of the three candles, take profit at 2R.`, ann: [{ t: 'idea' }] },
]; };

// 9 smart money: sweep, MSS, order block
D.smc = (C) => {
  const { b, a, sw, brks } = C; const out = []; const sweeps = [];
  for (let t = HIST + 10; t < b.length - MINF; t++) {
    const ks = sw.filter((s) => s.known <= t - 1 && s.i > t - 40);
    const hs = ks.filter((s) => s.kind === 'H'); const ls = ks.filter((s) => s.kind === 'L');
    const topH = hs.length ? hs.reduce((x, y) => (y.p > x.p ? y : x)) : null;
    const botL = ls.length ? ls.reduce((x, y) => (y.p < x.p ? y : x)) : null;
    if (botL && b[t].l < botL.p && b[t].c > botL.p - a[t] * 0.1 && botL.p - b[t].l > a[t] * 0.1 && b.slice(botL.i + 1, t).every((x) => x.l >= botL.p)) sweeps.push({ t, dir: 1, level: botL });
    if (topH && b[t].h > topH.p && b[t].c < topH.p + a[t] * 0.1 && b[t].h - topH.p > a[t] * 0.1 && b.slice(topH.i + 1, t).every((x) => x.h <= topH.p)) sweeps.push({ t, dir: -1, level: topH });
  }
  for (const s of sweeps) {
    const ext = s.dir > 0 ? lowest(b, s.t - 2, s.t + 3, 'l') : highest(b, s.t - 2, s.t + 3, 'h');
    const brk = brks.find((k) => k.dir === s.dir && k.t > s.t && k.t <= s.t + 25 && k.from < k.t);
    if (!brk || b.slice(s.t + 1, brk.t + 1).some((x) => (s.dir > 0 ? x.l < ext : x.h > ext))) continue;
    const ob = S.orderBlock(b, sw, brk); if (!ob || ob.i < s.t - 3) continue;
    if ((b[ob.i].c - b[ob.i].o) * s.dir >= 0) continue; // an order block must be the opposite colour
    const peak = s.dir > 0 ? highest(b, brk.t - 3, brk.t + 3, 'h') : lowest(b, brk.t - 3, brk.t + 3, 'l');
    for (let t = brk.t + 2; t < Math.min(b.length - MINF, brk.t + 30); t++) {
      const x = b[t];
      if (s.dir > 0 ? x.l < ext : x.h > ext) break;
      if (!(s.dir > 0 ? x.l <= ob.hi && x.c >= ob.lo : x.h >= ob.lo && x.c <= ob.hi)) continue;
      if (!ok(C, t)) break;
      const stop = ext - s.dir * a[t] * 0.2; const risk = Math.abs(x.c - stop);
      if (risk < a[t] * 0.8 || risk > a[t] * 5) break;
      out.push({ t, dir: s.dir, stop, sweep: s, ext, brk, ob, peak });
      break;
    }
  }
  return out;
};
const S_smc = (C, c, rel) => { const up = c.dir > 0; const { b } = C; const s = c.sweep; return [
  { cap: up ? 'Obvious lows like this are where many traders put their stop losses. That pile of resting orders is called liquidity.' : 'Obvious highs like this are where many traders put their stop losses. That pile of resting orders is called liquidity.', ann: [{ t: 'liq', i: rel(s.level.i), p: s.level.p, i2: rel(s.t) }] },
  { cap: up ? 'Price dipped under it, triggered those stops, and closed back above. That is a liquidity sweep: big players used those sell orders to fill their buys.' : 'Price poked over it, triggered those stops, and closed back below. That is a liquidity sweep: big players used those buy orders to fill their sells.', ann: [{ t: 'circle', i: rel(s.t), p: up ? b[s.t].l : b[s.t].h, label: 'Sweep', col: 'crush' }] },
  { cap: up ? 'Then price broke the last lower high. That is a market structure shift (MSS): the sellers lost control.' : 'Then price broke the last higher low. That is a market structure shift (MSS): the buyers lost control.', ann: [{ t: 'break', i1: rel(c.brk.from), i2: rel(c.brk.t), p: c.brk.price, label: 'MSS', dir: c.dir }] },
  { cap: up ? 'The last red candle before that push up is the order block (OB): where the big buy orders came in.' : 'The last green candle before that drop is the order block (OB): where the big sell orders came in.', ann: [{ t: 'zone', z: up ? 'demand' : 'supply', i: rel(c.ob.i), lo: c.ob.lo, hi: c.ob.hi, name: 'Order block (OB)' }] },
  { cap: up ? 'Price came back into the order block, in the lower half of the move: the discount zone, where buying is cheap.' : 'Price came back into the order block, in the upper half of the move: the premium zone, where selling is expensive.', ann: [{ t: 'fib', i: rel(up ? s.t : c.brk.t), lo: up ? c.ext : c.peak, hi: up ? c.peak : c.ext, up }] },
  { cap: `Textbook trade: ${up ? 'buy' : 'sell'}, stop loss beyond the sweep, take profit at 2R.`, ann: [{ t: 'idea' }] },
]; };

// 10 Fibonacci OTE
D.fib = (C) => {
  const { b, a, sw } = C; const out = [];
  for (let j = 1; j < sw.length; j++) {
    const A = sw[j - 1]; const B = sw[j];
    if (A.kind === B.kind) continue;
    const dir = B.kind === 'H' ? 1 : -1; const leg = Math.abs(B.p - A.p);
    if (leg < a[B.i] * 4 || B.i - A.i > 40) continue;
    if (S.trendAt(sw, B.known) !== dir) continue;
    for (let t = B.known; t < Math.min(b.length - MINF, B.i + 40); t++) {
      if (dir > 0 ? b[t].h > B.p : b[t].l < B.p) break;
      if (dir > 0 ? b[t].l < A.p : b[t].h > A.p) break;
      const r = Math.abs(B.p - (dir > 0 ? b[t].l : b[t].h)) / leg;
      if (r >= 0.618 && r <= 0.82 && (dir > 0 ? b[t].c > b[t].o : b[t].c < b[t].o) && ok(C, t)) { out.push({ t, dir, stop: A.p - dir * a[t] * 0.15, tgt: B.p + dir * leg * 0.272, A, B }); break; }
    }
  }
  return out;
};
const S_fib = (C, c, rel) => { const up = c.dir > 0; const lo = up ? c.A.p : c.B.p; const hi = up ? c.B.p : c.A.p; return [
  { cap: up ? 'Find a strong move in the trend direction: from this swing low to this swing high. That move is called the leg (or impulse).' : 'Find a strong move in the trend direction: from this swing high to this swing low. That move is called the leg (or impulse).', ann: [{ t: 'leg', i1: rel(c.A.i), p1: c.A.p, i2: rel(c.B.i), p2: c.B.p, col: up ? 'spike' : 'crush' }] },
  { cap: 'Stretch the Fibonacci tool over the leg. It marks how far price pulls back: 0.5 is half the move, 0.618 to 0.79 is the deep pullback zone.', ann: [{ t: 'fib', i: rel(c.A.i), lo, hi, up, full: true }] },
  { cap: up ? 'The 0.618 to 0.79 band is the optimal trade entry (OTE), also called the golden zone: a deep discount inside an uptrend.' : 'The 0.618 to 0.79 band is the optimal trade entry (OTE), also called the golden zone: a deep premium inside a downtrend.', ann: [] },
  { cap: up ? 'Price pulled back into the golden zone and closed green.' : 'Price pulled back into the golden zone and closed red.', ann: [{ t: 'circle', i: rel(c.t), p: up ? C.b[c.t].l : C.b[c.t].h, label: 'In the OTE' }] },
  { cap: `Textbook trade: ${up ? 'buy' : 'sell'}, stop loss beyond the start of the leg, take profit at the -0.27 extension (a bit past the leg's end).`, ann: [{ t: 'idea' }] },
]; };

// 12 breakout from a range
D.breakout = (C) => {
  const { b, a } = C; const out = [];
  for (let t = HIST + 40; t < b.length - MINF; t++) {
    if (!ok(C, t)) continue;
    const n = 24; const hi = highest(b, t - n, t - 1, 'h'); const lo = lowest(b, t - n, t - 1, 'l');
    const A = a[t - n - 1] || a[t];
    if (hi - lo > A * 3.2 || hi - lo < A * 1.2) continue;
    const x = b[t]; const body = Math.abs(x.c - x.o);
    for (const dir of [1, -1]) {
      if (!(dir > 0 ? x.c > hi + A * 0.15 : x.c < lo - A * 0.15) || body < A * 0.7 || (x.c - x.o) * dir <= 0) continue;
      if (dir > 0 ? b[t - 1].c > hi : b[t - 1].c < lo) continue;
      out.push({ t, dir, stop: (hi + lo) / 2, box: { i1: t - n, i2: t - 1, lo, hi } });
    }
  }
  return out;
};
const S_breakout = (C, c, rel) => { const up = c.dir > 0; return [
  { cap: 'For the last 24 candles price went sideways inside a tight box. That is a range, or consolidation: buyers and sellers roughly agree on price.', ann: [{ t: 'box', i1: rel(c.box.i1), i2: rel(c.box.i2), lo: c.box.lo, hi: c.box.hi, label: 'Range' }] },
  { cap: 'Ranges store energy. Stop losses pile up just outside both edges, so when one side finally gives way, the move can be fast.', ann: [] },
  { cap: up ? 'This candle closed clearly above the top of the box with a big body. That is a breakout.' : 'This candle closed clearly below the bottom of the box with a big body. That is a breakout.', ann: [{ t: 'circle', i: rel(c.t), p: C.b[c.t].c, label: 'Breakout' }] },
  { cap: `Textbook trade: ${up ? 'buy' : 'sell'} the breakout close, stop loss back at the middle of the range, take profit at 2R. Many breakouts fail; that is why the stop is close.`, ann: [{ t: 'level', i: rel(c.box.i1), p: (c.box.hi + c.box.lo) / 2, label: 'Middle of range', col: 'mute' }, { t: 'idea' }] },
]; };

// 13 mean reversion
D.meanrev = (C) => {
  const { b, a, m20, s20 } = C; const out = [];
  for (let t = HIST + 40; t < b.length - MINF; t++) {
    if (!ok(C, t) || m20[t] == null || !s20[t]) continue;
    if (er(b, t, 30) > 0.25) continue;
    for (const dir of [1, -1]) {
      const zPrev = (b[t - 1].c - m20[t - 1]) / s20[t - 1];
      const zLow = ((dir > 0 ? b[t].l : b[t].h) - m20[t]) / s20[t];
      if (!(dir > 0 ? Math.min(zPrev, zLow) <= -2.1 : Math.max(zPrev, zLow) >= 2.1)) continue;
      if ((b[t].c - b[t].o) * dir <= 0) continue;
      const stop = (dir > 0 ? lowest(b, t - 2, t, 'l') : highest(b, t - 2, t, 'h')) - dir * a[t] * 0.3;
      const tgt = m20[t]; const rr = Math.abs(tgt - b[t].c) / Math.abs(b[t].c - stop);
      if (rr < 1 || rr > 3) continue;
      out.push({ t, dir, stop, tgt, er: er(b, t, 30) });
    }
  }
  return out;
};
const S_meanrev = (C, c, rel, from) => { const up = c.dir > 0; const dec = S.MARKETS[C.sym].dec; const s0 = Math.max(from, c.t - 100);
  const mid = lineVals(C.m20, s0, c.t, dec); const top = C.m20.slice(s0, c.t + 1).map((m, j) => (m == null ? null : S.r(m + 2 * C.s20[s0 + j], dec + 1))); const bot = C.m20.slice(s0, c.t + 1).map((m, j) => (m == null ? null : S.r(m - 2 * C.s20[s0 + j], dec + 1)));
  return [
    { cap: `First check the kind of market. Price has gone nowhere overall: an efficiency ratio of ${c.er.toFixed(2)} (0 = pure chop, 1 = straight line). This is a ranging market, not a trend.`, ann: [] },
    { cap: 'Draw the 20-period moving average (MA): the average closing price of the last 20 candles. In a range, price keeps returning to it.', ann: [{ t: 'line', i: rel(s0), v: mid, col: 'gold', label: 'MA 20' }] },
    { cap: 'Add bands 2 standard deviations above and below (Bollinger Bands). Standard deviation measures how spread out prices are. For a perfect bell curve 95% would sit inside; real prices have fatter tails and stay inside roughly 85 to 90% of the time.', ann: [{ t: 'line', i: rel(s0), v: top, col: 'link', dash: true }, { t: 'line', i: rel(s0), v: bot, col: 'link', dash: true }] },
    { cap: up ? 'Price stretched below the lower band, then closed back up. Stretched too far from average: a mean reversion setup.' : 'Price stretched above the upper band, then closed back down. Stretched too far from average: a mean reversion setup.', ann: [{ t: 'circle', i: rel(c.t), p: up ? C.b[c.t].l : C.b[c.t].h, label: 'Stretched' }] },
    { cap: `Textbook trade: ${up ? 'buy' : 'sell'}, stop loss beyond the stretch, take profit back at the average. Targets are closer here, so 1:1 reward to risk is normal for this style.`, ann: [{ t: 'idea' }] },
  ]; };

// 14 momentum with moving averages
D.momentum = (C) => {
  const { b, a, e20, e50 } = C; const out = [];
  for (let t = HIST + 40; t < b.length - MINF; t++) {
    if (!ok(C, t) || e50[t - 20] == null) continue;
    for (const dir of [1, -1]) {
      let aligned = true; for (let j = t - 20; j <= t; j++) if ((e20[j] - e50[j]) * dir <= 0) { aligned = false; break; }
      if (!aligned || (e50[t] - e50[t - 10]) * dir <= 0) continue;
      const touch = dir > 0 ? b[t].l <= e20[t] + a[t] * 0.1 && b[t].c > e20[t] : b[t].h >= e20[t] - a[t] * 0.1 && b[t].c < e20[t];
      if (!touch || (b[t].c - b[t].o) * dir <= 0) continue;
      if (dir > 0 ? b[t - 3].l <= e20[t - 3] : b[t - 3].h >= e20[t - 3]) continue; // first touch after being away
      out.push({ t, dir, stop: (dir > 0 ? lowest(b, t - 3, t, 'l') : highest(b, t - 3, t, 'h')) - dir * a[t] * 0.3 });
    }
  }
  return out;
};
const S_momentum = (C, c, rel, from) => { const up = c.dir > 0; const dec = S.MARKETS[C.sym].dec; const s0 = Math.max(from, c.t - 120); return [
  { cap: 'Add two exponential moving averages (EMA): the 20 (fast, gold) and the 50 (slow, blue). An EMA is an average that weights recent candles more.', ann: [{ t: 'line', i: rel(s0), v: lineVals(C.e20, s0, c.t, dec), col: 'gold', label: 'EMA 20' }, { t: 'line', i: rel(s0), v: lineVals(C.e50, s0, c.t, dec), col: 'link', label: 'EMA 50' }] },
  { cap: up ? 'Fast above slow, both rising: momentum is up. Momentum traders only buy while this holds.' : 'Fast below slow, both falling: momentum is down. Momentum traders only sell while this holds.', ann: [] },
  { cap: up ? 'Price dipped back to the 20 EMA and bounced with a green candle. The average acted like a moving floor.' : 'Price rallied back to the 20 EMA and turned down with a red candle. The average acted like a moving ceiling.', ann: [{ t: 'circle', i: rel(c.t), p: up ? C.b[c.t].l : C.b[c.t].h, label: 'Touch of EMA 20' }] },
  { cap: `Textbook trade: ${up ? 'buy' : 'sell'} the touch, stop loss beyond the pullback, take profit at 2R.`, ann: [{ t: 'idea' }] },
]; };

// 15 opening range breakout (day trading), m15
const OPEN = { US30: [13, 30, 'New York'], NAS100: [13, 30, 'New York'], GER40: [7, 0, 'Frankfurt/London'], EURUSD: [7, 0, 'London'], XAUUSD: [7, 0, 'London'] };
D.orb = (C) => {
  const { b, a } = C; const out = []; if (C.tf !== 'm15') return out;
  const [hh, mm, city] = OPEN[C.sym];
  for (let i = HIST + 40; i < b.length - MINF; i++) {
    const d = new Date(b[i].t * 1000);
    if (d.getUTCHours() !== hh || d.getUTCMinutes() !== mm) continue;
    const mo = d.getUTCMonth(); if (mo < 3 || mo > 9) continue; // summer time months only (open times above)
    const r4 = b.slice(i, i + 4); if (r4.length < 4) continue;
    const hi = Math.max(...r4.map((x) => x.h)); const lo = Math.min(...r4.map((x) => x.l));
    if (hi - lo < a[i] * 1.5 || hi - lo > a[i] * 6) continue;
    for (let t = i + 4; t < i + 16 && t < b.length - MINF; t++) {
      const up = b[t].c > hi; const dn = b[t].c < lo;
      if (!up && !dn) continue;
      if (ok(C, t)) out.push({ t, dir: up ? 1 : -1, stop: (hi + lo) / 2, box: { i1: i, i2: i + 3, lo, hi }, city });
      break;
    }
  }
  return out;
};
const S_orb = (C, c, rel) => { const up = c.dir > 0; return [
  { cap: `Day traders watch the ${c.city} open, when a big wave of orders hits the market. Mark the high and low of the first hour: the opening range.`, ann: [{ t: 'box', i1: rel(c.box.i1), i2: rel(c.box.i2), lo: c.box.lo, hi: c.box.hi, label: 'Opening range' }] },
  { cap: 'The first hour shows where both sides are fighting. Whichever side breaks out of the range often drives the rest of the session.', ann: [] },
  { cap: up ? 'A 15-minute candle closed above the opening range high: an opening range breakout (ORB) to the upside.' : 'A 15-minute candle closed below the opening range low: an opening range breakout (ORB) to the downside.', ann: [{ t: 'circle', i: rel(c.t), p: C.b[c.t].c, label: 'ORB' }] },
  { cap: `Textbook trade: ${up ? 'buy' : 'sell'}, stop loss at the middle of the opening range, take profit at 2R. Day traders close before the session ends.`, ann: [{ t: 'level', i: rel(c.box.i1), p: (c.box.hi + c.box.lo) / 2, label: 'Middle of range', col: 'mute' }, { t: 'idea' }] },
]; };

// 16 scalping on 5m: EMA 9/21 pullback, 1.5R
D.scalp = (C) => {
  const { b, a, e9, e21 } = C; const out = []; if (C.tf !== 'm5') return out;
  for (let t = HIST + 40; t < b.length - MINF; t++) {
    if (!ok(C, t) || e21[t - 12] == null) continue;
    const h = new Date(b[t].t * 1000).getUTCHours(); if (h < 7 || h > 19) continue;
    for (const dir of [1, -1]) {
      let al = true; for (let j = t - 12; j <= t; j++) if ((e9[j] - e21[j]) * dir <= 0) { al = false; break; }
      if (!al) continue;
      const touch = dir > 0 ? b[t].l <= e9[t] && b[t].c > e9[t] : b[t].h >= e9[t] && b[t].c < e9[t];
      if (!touch || (b[t].c - b[t].o) * dir <= 0 || (dir > 0 ? b[t - 2].l <= e9[t - 2] : b[t - 2].h >= e9[t - 2])) continue;
      const stop = (dir > 0 ? lowest(b, t - 2, t, 'l') : highest(b, t - 2, t, 'h')) - dir * a[t] * 0.2;
      out.push({ t, dir, stop, tgt: b[t].c + dir * 1.5 * Math.abs(b[t].c - stop) });
    }
  }
  return out;
};
const S_scalp = (C, c, rel, from) => { const up = c.dir > 0; const dec = S.MARKETS[C.sym].dec; const s0 = Math.max(from, c.t - 90); return [
  { cap: 'Scalping means quick trades on small timeframes, here 5-minute candles. Trades last minutes, so you need a simple, fast rule.', ann: [] },
  { cap: 'Rule: EMA 9 (gold) above EMA 21 (blue) means short-term momentum is up; below means down.', ann: [{ t: 'line', i: rel(s0), v: lineVals(C.e9, s0, c.t, dec), col: 'gold', label: 'EMA 9' }, { t: 'line', i: rel(s0), v: lineVals(C.e21, s0, c.t, dec), col: 'link', label: 'EMA 21' }] },
  { cap: up ? 'Price dipped to the 9 EMA and closed back above it: a quick pullback in an up move.' : 'Price popped to the 9 EMA and closed back below it: a quick pullback in a down move.', ann: [{ t: 'circle', i: rel(c.t), p: up ? C.b[c.t].l : C.b[c.t].h, label: 'Pullback' }] },
  { cap: `Textbook scalp: ${up ? 'buy' : 'sell'}, tight stop loss, take profit at 1.5R. The spread (the gap between buy and sell price) costs more per trade when targets are this small.`, ann: [{ t: 'idea' }] },
]; };

// 17 swing on 4h: daily trend + pullback to the 4h EMA 50, 3R
D.swing = (C) => {
  const { b, a, e20, e50 } = C; const out = []; if (C.tf !== 'h4') return out;
  const Dd = ctx(C.sym, 'd1');
  for (let t = HIST + 40; t < b.length - MINF; t++) {
    if (!ok(C, t) || e50[t] == null) continue;
    const di = Dd.b.findIndex((x) => x.t + 86400 > b[t].t) - 1; if (di < 30 || Dd.e20[di] == null) continue;
    const ddir = Dd.b[di].c > Dd.e20[di] && Dd.e20[di] > Dd.e20[di - 5] ? 1 : Dd.b[di].c < Dd.e20[di] && Dd.e20[di] < Dd.e20[di - 5] ? -1 : 0;
    if (!ddir) continue;
    const dir = ddir;
    const touch = dir > 0 ? b[t].l <= e50[t] + a[t] * 0.2 && b[t].c > e50[t] : b[t].h >= e50[t] - a[t] * 0.2 && b[t].c < e50[t];
    if (!touch || (b[t].c - b[t].o) * dir <= 0 || (e20[t] - e50[t]) * dir <= 0) continue;
    const stop = (dir > 0 ? lowest(b, t - 4, t, 'l') : highest(b, t - 4, t, 'h')) - dir * a[t] * 0.4;
    out.push({ t, dir, stop, tgt: b[t].c + dir * 3 * Math.abs(b[t].c - stop) });
  }
  return out;
};
const S_swing = (C, c, rel, from) => { const up = c.dir > 0; const dec = S.MARKETS[C.sym].dec; const s0 = Math.max(from, c.t - 120); return [
  { tf: 'd1', cap: up ? 'Swing trades last days to weeks, so start on the daily chart. Price is above its rising 20-day average: the big picture is up.' : 'Swing trades last days to weeks, so start on the daily chart. Price is below its falling 20-day average: the big picture is down.', ann: [] },
  { cap: 'Drop to the 4-hour chart for the entry. The EMA 50 (blue) is the swing trader\'s favourite pullback line.', ann: [{ t: 'line', i: rel(s0), v: lineVals(C.e50, s0, c.t, dec), col: 'link', label: 'EMA 50' }, { t: 'line', i: rel(s0), v: lineVals(C.e20, s0, c.t, dec), col: 'gold', label: 'EMA 20' }] },
  { cap: up ? 'Price pulled back to the EMA 50 and closed green: the dip in the daily uptrend.' : 'Price rallied back to the EMA 50 and closed red: the bounce in the daily downtrend.', ann: [{ t: 'circle', i: rel(c.t), p: up ? C.b[c.t].l : C.b[c.t].h, label: 'Pullback' }] },
  { cap: `Textbook swing: ${up ? 'buy' : 'sell'}, wider stop loss beyond the pullback, take profit at 3R. Fewer trades, bigger targets, more patience.`, ann: [{ t: 'idea' }] },
]; };

// ---------- composites ----------
function htfTrend(sym, time, tf = 'h4') { const H = ctx(sym, tf); const i = H.b.findIndex((x) => x.t + TFS[tf] > time) - 1; return i > 20 ? S.trendAt(H.sw, i) : 0; }
D.topdown = (C) => { if (C.tf !== 'h1') return []; return [...D.trend(C).map((c) => ({ ...c, base: 'trend' })), ...D.sr(C).map((c) => ({ ...c, base: 'sr' })), ...D.fib(C).map((c) => ({ ...c, base: 'fib' })), ...D.choch(C).map((c) => ({ ...c, base: 'choch' })), ...D.sd(C).map((c) => ({ ...c, base: 'sd' }))].filter((c) => htfTrend(C.sym, C.b[c.t].t) === c.dir); };
const S_topdown = (C, c, rel, from) => { const up = c.dir > 0; const inner = ({ trend: S_trend, sr: S_sr, fib: S_fib, choch: S_choch, sd: S_sd })[c.base](C, c, rel, from); return [
  { tf: 'h4', cap: up ? 'Top-down analysis: start high. On the 4-hour chart the trend is up: higher highs and higher lows. So today we only look for buys.' : 'Top-down analysis: start high. On the 4-hour chart the trend is down: lower highs and lower lows. So today we only look for sells.', ann: [] },
  { cap: 'Now drop to the 1-hour chart to find the entry. Two timeframes agreeing is called confluence.', ann: [] },
  ...inner.slice(0, -1),
  { cap: `Full plan: ${up ? 'buy' : 'sell'} here, stop loss beyond the structure, take profit at 2R, and size the trade so the stop costs 1% of the account.`, ann: [{ t: 'idea' }] },
]; };
D.atr = (C) => D.momentum(C).map((c) => { const e = C.b[c.t].c; const stop = e - c.dir * 2 * C.a[c.t]; return { ...c, stop, tgt: e + c.dir * 4 * C.a[c.t] }; });
const S_atr = (C, c, rel, from) => { const up = c.dir > 0; const A = C.a[c.t]; const spec = SPEC[C.sym]; const perLot = 2 * A * spec.contract; const lots = Math.floor((100 / perLot) * 100) / 100; const base = S_momentum(C, c, rel, from); return [
  base[0],
  { cap: `Average True Range (ATR 14) is the average size of the last 14 candles, gaps included. Here it is ${dist(C.sym, A)}: that is this market's normal noise right now.`, ann: [] },
  { cap: `Volatility stop: put the stop loss 2 ATR away (${dist(C.sym, 2 * A)}), so normal noise does not knock you out. Calm markets get tight stops, wild markets get wide ones.`, ann: [{ t: 'level', i: rel(c.t - 10), p: C.b[c.t].c - c.dir * 2 * A, label: '2 ATR stop', col: 'crush' }] },
  { cap: `Position sizing: risk 1% of $10,000 = $100. One lot loses ${perLot >= 1 ? '$' + perLot.toFixed(0) : '$' + perLot.toFixed(2)} at the stop, so the size is about ${lots} lots. The stop sets the size, never the other way round.`, ann: [] },
  { cap: `Trade: ${up ? 'buy' : 'sell'}, stop 2 ATR, target 4 ATR (2R).`, ann: [{ t: 'idea' }] },
]; };
D.regime = (C) => [...D.meanrev(C).map((c) => ({ ...c, base: 'mr' })), ...D.momentum(C).map((c) => ({ ...c, base: 'mo', er: er(C.b, c.t, 30) })).filter((c) => c.er > 0.35)];
const S_regime = (C, c, rel, from) => { const inner = c.base === 'mr' ? S_meanrev(C, c, rel, from) : S_momentum(C, c, rel, from); const e = (c.er != null ? c.er : er(C.b, c.t, 30)); return [
  { cap: `Regime first: efficiency ratio over 30 candles = net move / total distance travelled = ${e.toFixed(2)}. ${e < 0.25 ? 'Below 0.25: choppy, a range regime. Trend rules lose money here; mean reversion fits.' : 'Above 0.35: directional, a trend regime. Fading moves loses money here; momentum fits.'}`, ann: [] },
  ...(c.base === 'mr' ? inner.slice(1) : inner),
]; };

// =====================================================================
// v5: mixed round types, bosses, quant levels, per-level files
// =====================================================================
let seed = 20261202;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const H = ['h1', 'h4']; const M = ['m15', 'h1', 'h4'];
const FUT_SPOT = K.FUT_SPOT;
const TRADERS = ['Maya', 'Theo', 'Ines', 'Kofi', 'Lena'];

function chartBase(C, t, fut) {
  const v = views(C, t); const m = S.MARKETS[C.sym];
  return { v, o: { sym: C.sym, tf: C.tf, at: C.b[t].t, fut, atr: S.r(C.a[t], m.dec + 1) } };
}
const mkCall = (c, L) => ({ kind: 'call', ...round(c, L) });
const mkStop = (c, L) => ({ ...round(c, L), kind: 'stop' });
function mkSkip(c, L, flaw) {
  const r = round(c, L); const C = c.C; const e = C.b[c.t].c; const risk = Math.abs(e - c.stop); const d = c.dir;
  let p;
  if (flaw === 'tight') { const st = e - d * risk * 0.35; p = { dir: d, stop: st, target: e + d * 2 * Math.abs(e - st) }; }
  else if (flaw === 'rr') p = { dir: d, stop: c.stop, target: e + d * risk };
  else if (flaw === 'against') p = { dir: -d, stop: e + d * risk, target: e - d * 2 * risk };
  else p = { dir: d, stop: c.stop, target: r.book.target };
  const res = sim(C, c.t, p.dir, p.stop, p.target);
  const dec = S.MARKETS[C.sym].dec;
  return { ...r, kind: 'skip', pitch: { dir: p.dir, stop: S.r(p.stop, dec), target: S.r(p.target, dec), flaw: flaw || null, trader: TRADERS[Math.floor(rnd() * TRADERS.length)], how: res.how, at: res.at, R: S.r(res.R, 2) } };
}
const pb = (C, i, pad = 0) => ({ lo: C.b[i].l - pad, hi: C.b[i].h + pad });
const SPOT = {
  candles: (C, c) => (c.kind === 'pin' ? { q: 'Tap the pin bar: the candle with the long wick that rejected price.', i1: c.t, i2: c.t, ...pb(C, c.t) } : { q: `Tap the ${c.dir > 0 ? 'bullish' : 'bearish'} engulfing candle.`, i1: c.t, i2: c.t, ...pb(C, c.t) }),
  trend: (C, c) => { const sl = (c.tl.p2 - c.tl.p1) / (c.tl.i2 - c.tl.i1); const line = (i) => c.tl.p1 + sl * (i - c.tl.i1); if (!holds(C.b, C.a, c.tl.i1, c.t + 8, line, c.dir, 0.15)) return null; return ({ q: c.dir > 0 ? 'Tap the higher low (HL) the trendline is drawn from: the second rising swing low.' : 'Tap the lower high (LH) the trendline is drawn from: the second falling swing high.', i1: c.tl.i2, i2: c.tl.i2, lo: c.tl.p2 - C.a[c.t] * 0.4, hi: c.tl.p2 + C.a[c.t] * 0.4 }); },
  sr: (C, c) => ({ q: c.kind === 'flip' ? 'Tap the level that flipped: old resistance that became support (or the other way round).' : c.dir > 0 ? 'Tap the support level: the price where buyers keep stepping in.' : 'Tap the resistance level: the price where sellers keep stepping in.', i1: null, lo: c.lvl - C.a[c.t] * 0.3, hi: c.lvl + C.a[c.t] * 0.3 }),
  tlbreak: (C, c) => ({ q: 'Tap the candle that broke the trendline with a close.', i1: c.tb, i2: c.tb, ...pb(C, c.tb), pre: (rel) => [{ t: 'trendline', i1: rel(c.tl.i1), p1: c.tl.p1, i2: rel(c.tl.i2), p2: c.tl.p2 }] }),
  double: (C, c) => ({ q: `Tap the neckline of the double ${c.dir > 0 ? 'bottom' : 'top'}.`, i1: null, lo: c.neck - C.a[c.t] * 0.3, hi: c.neck + C.a[c.t] * 0.3 }),
  choch: (C, c) => ({ q: 'Tap the candle that made the change of character (CHoCH): the first close through a swing against the trend.', i1: c.k.t, i2: c.k.t, ...pb(C, c.k.t) }),
  sd: (C, c) => ({ q: `Tap the ${c.dir > 0 ? 'demand' : 'supply'} zone: the base candle the explosive move left from.`, i1: c.k - 1, i2: c.k - 1, lo: c.zone.lo, hi: c.zone.hi }),
  fvg: (C, c) => ({ q: 'Tap the fair value gap (FVG): the space between candle 1 and candle 3 that never overlapped.', i1: c.g.k - 1, i2: c.g.k + 1, lo: c.g.lo, hi: c.g.hi }),
  smc: (C, c) => ({ q: 'Tap the order block (OB): the last opposite-colour candle before the move that broke structure.', i1: c.ob.i, i2: c.ob.i, lo: c.ob.lo, hi: c.ob.hi }),
  fib: (C, c) => { const L = Math.abs(c.B.p - c.A.p); const up = c.dir > 0; const z1 = up ? c.B.p - 0.79 * L : c.B.p + 0.618 * L; const z2 = up ? c.B.p - 0.618 * L : c.B.p + 0.79 * L; return { q: 'The arrow is the leg. Tap the golden zone: the 0.618 to 0.79 pullback of that leg.', i1: null, lo: z1, hi: z2, pre: (rel) => [{ t: 'leg', i1: rel(c.A.i), p1: c.A.p, i2: rel(c.B.i), p2: c.B.p, col: up ? 'spike' : 'crush' }] }; },
  breakout: (C, c) => ({ q: 'Tap the candle that broke out of the range.', i1: c.t, i2: c.t, ...pb(C, c.t) }),
  momentum: (C, c, from) => { const dec = S.MARKETS[C.sym].dec; const s0 = Math.max(from, c.t - 120); return { q: 'Tap the candle that pulled back to the EMA 20 (gold) and bounced off it.', i1: c.t, i2: c.t, ...pb(C, c.t), pre: (rel) => [{ t: 'line', i: rel(s0), v: lineVals(C.e20, s0, c.t + 8, dec), col: 'gold', label: 'EMA 20' }, { t: 'line', i: rel(s0), v: lineVals(C.e50, s0, c.t + 8, dec), col: 'link', label: 'EMA 50' }] }; },
  orb: (C, c) => ({ q: `The dashed line marks the ${c.city} open. Tap the high of the opening range (the first hour).`, i1: null, lo: c.box.hi - C.a[c.t] * 0.25, hi: c.box.hi + C.a[c.t] * 0.25, pre: (rel) => [{ t: 'vline', i: rel(c.box.i1), label: `${c.city} open` }] }),
};
function mkSpot(c, L) {
  const fn = SPOT[L.det]; if (!fn) return null;
  const C = c.C; const t2 = c.t + 8; if (t2 >= C.b.length - FUT_SPOT) return null;
  const { v, o } = chartBase(C, t2, FUT_SPOT); const rel = (i) => i - v.from;
  const sp = fn(C, c, v.from); if (!sp) return null;
  const steps = L.steps(C, c, rel, v.from).map((s) => ({ ...s, ann: s.ann.filter((a) => a.t !== 'idea') })).filter((s) => !/^Textbook|^Trade|^Full plan/.test(s.cap));
  return { kind: 'spot', id: `${L.id}-spot-${C.sym}-${C.tf}-${o.at}`, ...o, q: sp.q, target: { i1: sp.i1 == null ? null : rel(sp.i1), i2: sp.i2 == null ? null : rel(sp.i2), lo: S.r(sp.lo, o.dec + 1), hi: S.r(sp.hi, o.dec + 1) }, pre: sp.pre ? sp.pre(rel) : [], steps };
}
function mkSpeed() {
  const pool = { up: [], down: [], range: [] };
  for (const sym of Object.keys(S.MARKETS)) {
    const C = ctx(sym, 'h1'); const { b, a } = C;
    for (let t = 200; t < b.length - 5; t += 23) {
      const e = er(b, t, 50); const net = (b[t].c - b[t - 50].c) / a[t]; const hi = highest(b, t - 50, t, 'h'); const lo = lowest(b, t - 50, t, 'l');
      const k = e > 0.38 && net > 5 ? 'up' : e > 0.38 && net < -5 ? 'down' : e < 0.1 && (hi - lo) / a[t] < 8 ? 'range' : null;
      if (k) pool[k].push({ name: S.MARKETS[sym].name, dec: S.MARKETS[sym].dec, bars: S.pack(b.slice(t - 59, t + 1), S.MARKETS[sym].dec), ans: k });
    }
  }
  const items = [];
  for (const k of ['up', 'down', 'range']) for (let n = 0; n < 24 && pool[k].length; n++) items.push(pool[k].splice(Math.floor(rnd() * pool[k].length), 1)[0]);
  return items;
}

// ---------- graded pools ----------
const used = new Set();
let CUR = 0; // setups may repeat across levels, never inside one level's pools (one per market, timeframe and day)
const keyOf = (c) => `${CUR}:${c.C.sym}:${c.C.tf}:${Math.floor(c.C.b[c.t].t / 86400)}`;
function pool(L) {
  const list = [];
  for (const sym of Object.keys(S.MARKETS)) for (const tf of L.tfs) { const C = ctx(sym, tf); for (const c of D[L.det](C)) list.push({ C, ...c }); }
  const graded = [];
  for (const c of list) {
    const e = c.C.b[c.t].c; const tgt = c.tgt != null ? c.tgt : e + c.dir * 2 * Math.abs(e - c.stop);
    if ((tgt - e) * c.dir <= 0 || (e - c.stop) * c.dir <= 0) continue;
    graded.push({ c, r: sim(c.C, c.t, c.dir, c.stop, tgt), riskA: Math.abs(e - c.stop) / c.C.a[c.t] });
  }
  const seen = new Set(); const bt = graded.filter((g) => { const k = `${g.c.C.sym}${g.c.C.tf}${Math.floor(g.c.t / 12)}`; if (seen.has(k)) return false; seen.add(k); return true; });
  const wins = bt.filter((g) => g.r.how === 'target').length;
  const stats = { n: bt.length, win: S.r(bt.length ? wins / bt.length : 0, 3), exp: S.r(bt.reduce((s, g) => s + g.r.R, 0) / (bt.length || 1), 2) };
  const ok2 = graded.filter((g) => g.riskA >= (L.minR || 0.6) && g.riskA <= (L.maxR || 3.2));
  const W = ok2.filter((g) => g.r.how === 'target' && g.r.at <= 80).sort((x, y) => ((x.r.at < 4 ? 1000 : 0) + x.r.at) - ((y.r.at < 4 ? 1000 : 0) + y.r.at));
  const ups = W.filter((g) => g.c.dir > 0); const dns = W.filter((g) => g.c.dir < 0);
  const wins2 = []; for (let i = 0; i < Math.max(ups.length, dns.length); i++) { if (ups[i]) wins2.push(ups[i].c); if (dns[i]) wins2.push(dns[i].c); }
  const losses = ok2.filter((g) => g.r.how === 'stop' && g.r.at >= 4).sort((x, y) => x.r.at - y.r.at).map((g) => g.c);
  const any = ok2.map((g) => g.c).sort(() => rnd() - 0.5);
  return { stats, wins: wins2, losses, any };
}
function takeFrom(arr, perSym, fn) {
  for (const c of arr) {
    const k = keyOf(c); if (used.has(k)) continue;
    if (perSym && perSym[c.C.sym] >= 2) continue;
    const r = fn(c); if (!r) continue;
    used.add(k); if (perSym) perSym[c.C.sym] = (perSym[c.C.sym] || 0) + 1;
    return r;
  }
  return null;
}
let flawI = 0; const FLAWS = [null, 'tight', null, 'rr', null, 'against'];
function chartRound(kind, P, L, perSym, wantLoss) {
  if (kind === 'call') return takeFrom(wantLoss ? P.losses : P.wins, perSym, (c) => mkCall(c, L)) || takeFrom(P.wins, perSym, (c) => mkCall(c, L));
  if (kind === 'spot') return takeFrom(P.any, perSym, (c) => mkSpot(c, L)) || takeFrom(P.wins, null, (c) => mkSpot(c, L));
  if (kind === 'stop') return takeFrom(P.any, perSym, (c) => mkStop(c, L));
  if (kind === 'skip') { const f = FLAWS[flawI++ % FLAWS.length]; return takeFrom(P.any, perSym, (c) => mkSkip(c, L, f)); }
  if (kind === 'speed') return mkSpeed();
  return null;
}

// ---------- quant helpers ----------
function mc(win, R, risk, n, runs, s0 = 7) {
  let s = s0; const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const out = [];
  for (let k = 0; k < runs; k++) { let eq = 1; let peak = 1; let dd = 0; let streak = 0; let maxStreak = 0; const curve = [1];
    for (let i = 0; i < n; i++) { const w = r() < win; eq *= 1 + (w ? R * risk : -risk); peak = Math.max(peak, eq); dd = Math.max(dd, 1 - eq / peak); streak = w ? 0 : streak + 1; maxStreak = Math.max(maxStreak, streak); curve.push(eq); }
    out.push({ eq, dd, maxStreak, curve }); }
  return out;
}
const pct = (x) => `${Math.round(x * 100)}%`;
function opts(correct, wrongs, fmtf) { const all = [correct, ...wrongs].map(fmtf); const order = all.map((_, i) => i).sort(() => rnd() - 0.5); return { options: order.map((i) => all[i]), answer: order.indexOf(0) }; }
const calc = (q, correct, wrongs, fmtf, explain, viz) => ({ kind: 'calc', q, ...opts(correct, wrongs, fmtf), explain, viz: viz || null });
function dailyRets(sym) { const b = all[sym].d1; const m = new Map(); for (let i = 1; i < b.length; i++) m.set(Math.floor(b[i].t / 86400), b[i].c / b[i - 1].c - 1); return m; }
function corr(a, b) { const ks = [...a.keys()].filter((k) => b.has(k)); const x = ks.map((k) => a.get(k)); const y = ks.map((k) => b.get(k)); const mx = x.reduce((s, v) => s + v, 0) / x.length; const my = y.reduce((s, v) => s + v, 0) / y.length; let sxy = 0; let sxx = 0; let syy = 0; for (let i = 0; i < x.length; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; } return { r: sxy / Math.sqrt(sxx * syy), pts: x.map((v, i) => [S.r(v * 100, 2), S.r(y[i] * 100, 2)]), n: x.length }; }
function sweep() {
  const out = [];
  for (const f of [10, 20, 30]) for (const sl of [50, 100, 200]) {
    const res = { f, s: sl, a: [], b: [] };
    for (const sym of Object.keys(S.MARKETS)) {
      const C = ctx(sym, 'h1'); const { b, a } = C; const ef = ema(b, f); const es = ema(b, sl); const mid = Math.floor(b.length / 2);
      for (let t = 220; t < b.length - MINF; t++) {
        for (const dir of [1, -1]) {
          let al = true; for (let j = t - 15; j <= t; j++) if (ef[j] == null || es[j] == null || (ef[j] - es[j]) * dir <= 0) { al = false; break; }
          if (!al) continue;
          const touch = dir > 0 ? b[t].l <= ef[t] && b[t].c > ef[t] : b[t].h >= ef[t] && b[t].c < ef[t];
          if (!touch || (b[t].c - b[t].o) * dir <= 0 || (dir > 0 ? b[t - 3].l <= ef[t - 3] : b[t - 3].h >= ef[t - 3])) continue;
          const stop = (dir > 0 ? lowest(b, t - 3, t, 'l') : highest(b, t - 3, t, 'h')) - dir * a[t] * 0.3;
          const R = sim(C, t, dir, stop, b[t].c + dir * 2 * Math.abs(b[t].c - stop)).R;
          (t < mid ? res.a : res.b).push(R);
        }
      }
    }
    const av = (v) => v.reduce((s, x) => s + x, 0) / (v.length || 1);
    out.push({ f, s: sl, inN: res.a.length, inE: S.r(av(res.a), 3), outN: res.b.length, outE: S.r(av(res.b), 3) });
  }
  return out;
}

// ---------- quant levels ----------
function quantLevels(statsById) {
  const L = {};
  const mo = statsById[14]; const mr = statsById[13];
  L[20] = [
    calc('Your take profit is 2R: you win twice what you risk. What win rate do you need just to break even?', 1 / 3, [0.25, 0.5, 0.6], pct, 'Break-even win rate = 1 / (1 + R) = 1 / 3 = 33%. Win more than a third of 2R trades and you are ahead, before costs.', { t: 'bars', title: 'Break-even win rate by target', items: [[0.5, 1 / 1.5], [1, 0.5], [2, 1 / 3], [3, 0.25], [4, 0.2]].map(([r, w]) => [`${r}R`, w]) }),
    calc('A rule wins 40% of the time. Winners make 2R, losers lose 1R. What is its expectancy per trade?', 0.2, [-0.2, 0.4, 0.8], (x) => `${x > 0 ? '+' : ''}${x.toFixed(1)}R`, 'Expectancy = 0.40 x 2R - 0.60 x 1R = 0.8R - 0.6R = +0.2R per trade. Over 100 trades risking $100 each, that is about +$2,000 on average.'),
    calc('Which system makes more money over time? A wins 70% with +0.5R winners. B wins 30% with +3R winners. Both lose 1R on losers.', 1, [0, 2], (x) => ['A: it wins far more often', 'B: bigger winners pay for the losers', 'They are the same'][x], 'A: 0.7 x 0.5 - 0.3 x 1 = +0.05R. B: 0.3 x 3 - 0.7 x 1 = +0.2R. Win rate alone tells you nothing; expectancy is what pays.'),
    calc(`On the game's data the momentum rule (level 14) found ${mo.n} trades and hit its 2R target ${pct(mo.win)} of the time. Roughly what was its expectancy?`, mo.exp, [mo.exp + 0.35, mo.exp - 0.3, mo.exp + 0.8], (x) => `${x > 0 ? '+' : ''}${x.toFixed(2)}R`, `Measured: ${mo.exp > 0 ? '+' : ''}${mo.exp.toFixed(2)}R per trade. About ${pct(mo.win)} x 2R minus the losers gives close to zero: a ${pct(mo.win)} hit rate at 2R is right at break-even (33%).`),
    calc(`Mean reversion (level 13) measured ${mr.exp > 0 ? '+' : ''}${mr.exp.toFixed(2)}R per trade before costs. If the spread costs 0.1R per trade, what is left?`, mr.exp - 0.1, [mr.exp, mr.exp + 0.1, mr.exp - 0.3], (x) => `${x > 0 ? '+' : ''}${x.toFixed(2)}R`, 'Costs come off every single trade, winners and losers. A thin edge disappears fast: short-term styles must beat their costs first.'),
  ];
  const m40 = mc(0.4, 2, 0.01, 100, 2000);
  const s6 = m40.filter((x) => x.maxStreak >= 6).length / m40.length;
  const runs = (risk) => mc(0.4, 2, risk, 100, 2000);
  const r1 = runs(0.01); const r2 = runs(0.02); const r5 = runs(0.05);
  const med = (v) => v.slice().sort((a, b) => a - b)[Math.floor(v.length / 2)];
  const dd1 = med(r1.map((x) => x.dd)); const dd5 = med(r5.map((x) => x.dd));
  const curves = (rs) => rs.slice(0, 24).map((x) => x.curve.filter((_, i) => i % 2 === 0).map((v) => S.r(v, 3)));
  L[21] = [
    { kind: 'sim', q: 'A good rule: 40% win rate, 2R winners, positive expectancy. Over 100 trades, how often do you get a losing streak of 6 or more in a row?', ...opts(s6, [0.1, 0.3, 0.02].map((v) => (Math.abs(v - s6) < 0.08 ? v + 0.4 : v)), pct), explain: `In 2,000 simulated runs, ${pct(s6)} had a streak of 6 or more losses. Long losing streaks are normal even for a winning rule; plan for them before they happen.`, win: 0.4, R: 2, risk: 0.01 },
    { kind: 'sim', q: 'Same rule. Risking 1% per trade, what is the typical (median) worst drawdown over 100 trades?', ...opts(dd1, [dd1 / 3, dd1 * 2.5, dd1 * 4], pct), explain: `Median worst drawdown at 1% risk: ${pct(dd1)}. A drawdown is the fall from your highest balance to the lowest point after it.`, win: 0.4, R: 2, risk: 0.01 },
    { kind: 'sim', q: 'Now risk 5% per trade on the same rule. Typical worst drawdown?', ...opts(dd5, [dd1, dd5 / 2.5, Math.min(0.95, dd5 * 1.8)], pct), explain: `Median worst drawdown at 5% risk: ${pct(dd5)}. Same edge, same trades, five times the size: the swings become hard to survive, financially and emotionally.`, win: 0.4, R: 2, risk: 0.05 },
    calc('You are down 50% on your account. What gain do you need just to get back to where you started?', 1, [0.5, 0.75, 1.5], pct, 'From $5,000 back to $10,000 is +$5,000 on $5,000: +100%. Losses hurt more than gains help, which is why traders protect the downside first.', { t: 'bars', title: 'Gain needed to recover a loss', items: [0.1, 0.2, 0.3, 0.5, 0.75].map((l) => [`-${l * 100}%`, l / (1 - l)]) }),
    calc('Why do professional traders cut their size after a drawdown?', 0, [1, 2], (x) => ['To keep losses small while they check if the edge still works', 'Because the market owes them a win', 'To make the money back faster'][x], 'Cutting size in a drawdown limits damage while you find out whether the rule stopped working or it is normal variance. Increasing size to win it back is how accounts blow up.'),
  ];
  L[21][0].viz = { t: 'curves', title: '24 runs of 100 trades, 40% win, 2R, 1% risk', curves: curves(r1) };
  L[21][2].viz = { t: 'curves', title: '24 runs of 100 trades, 40% win, 2R, 5% risk', curves: curves(r5) };
  void r2;
  const ruin = (risk) => mc(0.4, 2, risk, 200, 2000).filter((x) => x.curve.some((v) => v <= 0.5)).length / 2000;
  const ru1 = ruin(0.01); const ru5 = ruin(0.05); const ru10 = ruin(0.1);
  const kelly = 0.4 - 0.6 / 2;
  L[22] = [
    calc('Account $10,000, risk 1%. Gold: your stop is $8.00 below entry and 1 lot is 100 ounces. How many lots?', 0.125, [1.25, 0.5, 0.01], (x) => `${x} lots`, 'Risk = $100. One lot loses 100 oz x $8 = $800 at the stop. Size = $100 / $800 = 0.125 lots (0.12 after rounding down).'),
    calc('NASDAQ 100: 1 lot = $1 per point. Your stop is 60 points away and you risk $100. How many lots?', 100 / 60, [1, 6, 0.6], (x) => `${x.toFixed(2)} lots`, '$100 / (60 points x $1) = 1.67 lots. The wider the stop, the smaller the size: the dollar risk stays the same.'),
    calc('40% win rate, 2R winners. The Kelly formula, f = W - (1 - W) / R, gives the "optimal" fraction to risk. What is it?', kelly, [0.02, 0.2, 0.4], pct, `f = 0.4 - 0.6 / 2 = 0.1 = 10% per trade. Real edges are uncertain, so pros use a quarter to a half of Kelly at most, or a fixed 0.5 to 1%.`),
    { kind: 'sim', q: 'Same rule, 200 trades. Risking 10% per trade (full Kelly), how often does the account lose half its value at some point?', ...opts(ru10, [ru1, Math.max(0.01, ru10 / 4), Math.min(0.99, ru10 + 0.3)].map((v) => (Math.abs(v - ru10) < 0.05 ? v + 0.2 : v)), pct), explain: `Simulated: ${pct(ru10)} at 10%, ${pct(ru5)} at 5%, ${pct(ru1)} at 1%. "Optimal" growth comes with brutal swings. Small fixed risk keeps you in the game.`, win: 0.4, R: 2, risk: 0.1 },
    calc('Your stop on EUR/USD is 25 pips. 1 lot = $10 per pip. You risk 1% of $10,000. Size?', 0.4, [4, 0.04, 2.5], (x) => `${x} lots`, '$100 / (25 pips x $10) = 0.4 lots.'),
  ];
  const syms = Object.keys(S.MARKETS); const R = {}; for (const s of syms) R[s] = dailyRets(s);
  const pairs = []; for (let i = 0; i < syms.length; i++) for (let j = i + 1; j < syms.length; j++) { const c = corr(R[syms[i]], R[syms[j]]); pairs.push({ a: syms[i], b: syms[j], ...c }); }
  pairs.sort((x, y) => y.r - x.r);
  const top = pairs[0]; const low = pairs.reduce((x, y) => (Math.abs(y.r) < Math.abs(x.r) ? y : x));
  const nm = (s) => S.MARKETS[s].name;
  const comb = Math.sqrt(2 + 2 * top.r);
  L[23] = [
    calc('Which pair moved most together day to day on the game\'s data?', 0, [1, 2, 3], (x) => [`${nm(top.a)} and ${nm(top.b)}`, `${nm(low.a)} and ${nm(low.b)}`, `${nm(pairs[pairs.length - 1].a)} and ${nm(pairs[pairs.length - 1].b)}`, `${nm(pairs[Math.floor(pairs.length / 2)].a)} and ${nm(pairs[Math.floor(pairs.length / 2)].b)}`][x], `Correlation measures how two markets move together, from -1 (opposite) to +1 (in step). ${nm(top.a)} and ${nm(top.b)}: ${top.r.toFixed(2)} over ${top.n} days.`, { t: 'scatter', title: `${nm(top.a)} vs ${nm(top.b)}, daily % change`, pts: top.pts, r: S.r(top.r, 2) }),
    calc(`You buy ${nm(top.a)} and ${nm(top.b)}, risking 1% on each. Their correlation is ${top.r.toFixed(2)}. Your real risk is closest to:`, comb, [1, 2.8, 0.5], (x) => `${x.toFixed(1)}%`, `Combined risk = sqrt(1² + 1² + 2 x ${top.r.toFixed(2)} x 1 x 1) = ${comb.toFixed(2)}%. Two highly correlated trades are almost one trade at double size.`),
    calc(`${nm(low.a)} and ${nm(low.b)} had a correlation of ${low.r.toFixed(2)}. What does that mean?`, 0, [1, 2], (x) => ['Their daily moves were mostly unrelated', 'They always move in opposite directions', 'One causes the other'][x], 'Near 0 means little linear relationship. Correlation also never proves cause, and it changes over time, especially in a crash, when many markets suddenly move together.', { t: 'scatter', title: `${nm(low.a)} vs ${nm(low.b)}, daily % change`, pts: low.pts, r: S.r(low.r, 2) }),
    calc('Why do risk managers cap total exposure across correlated trades, not just risk per trade?', 1, [0, 2], (x) => ['Because brokers require it', 'Because correlated losers tend to hit on the same day', 'Because it increases returns'][x], 'Five "1% trades" in markets that move together can lose 4 to 5% in one bad day. Desks limit risk per theme (for example all US indices together).'),
  ];
  const sw = sweep(); const best = sw.reduce((x, y) => (y.inE > x.inE ? y : x));
  L[24] = [
    calc(`We tested 9 settings of the momentum rule on the first half of the data. Best: EMA ${best.f} / ${best.s} at ${best.inE > 0 ? '+' : ''}${best.inE.toFixed(2)}R per trade (${best.inN} trades). What did the same setting do in the second half?`, best.outE, [best.inE, best.inE + 0.15, Math.abs(best.inE) + 0.3], (x) => `${x > 0 ? '+' : ''}${x.toFixed(2)}R`, `Second half: ${best.outE > 0 ? '+' : ''}${best.outE.toFixed(2)}R over ${best.outN} trades. Picking the best of many settings on past data finds luck as much as edge: that is overfitting. Always test on data you did not tune on (out-of-sample).`, { t: 'pairs', title: 'Each setting: first half (in-sample) vs second half (out-of-sample), R per trade', items: sw.map((x) => [`${x.f}/${x.s}`, x.inE, x.outE]) }),
    calc('A swing low in this game is confirmed 3 candles later. A backtest that buys exactly at the swing low as it happens is:', 0, [1, 2], (x) => ['Using look-ahead bias: it knows the future', 'Fine, the low is on the chart', 'Overfitting'][x], 'The swing is only known 3 candles after it forms. Buying at the low uses information you could not have had. Look-ahead bias makes backtests look far better than reality.'),
    calc('A rule made +0.2R per trade over 30 trades. Results vary by about 1.5R per trade (standard deviation). Is the edge proven?', 1, [0], (x) => ['Yes, it is positive', 'No: t = 0.2 / (1.5 / √30) ≈ 0.73, well below 2'][x], 'Rough test: t = average / (spread / √trades). You want t above about 2. Here it is 0.73: this result is easily luck. You would need roughly 220 trades at the same numbers.'),
    calc('Every chart in Chart School\'s trade rounds was picked because the setup was a clean example, and most of them worked. If you judged the strategies only by these charts, you would be making which mistake?', 0, [1, 2], (x) => ['Selection bias: the examples were chosen, not random', 'Look-ahead bias', 'Correlation'][x], 'Hand-picked examples always look great. That is why each level\'s pro notes show the backtest on every setup the rule found, not just the good ones.'),
    calc('Which is the most honest way to judge a new strategy?', 2, [0, 1], (x) => ['Find the best settings on all your data', 'Count how many famous traders use it', 'Fix the rules first, then test on data you never looked at, including costs'][x], 'Decide the rules before you look, include spreads and fees, and test out-of-sample. Then trade it small and compare live results with the test.'),
  ];
  return L;
}

// ---------- assemble ----------
const SPEC_L = [
  { id: 1, det: 'candles', steps: S_candles, tfs: H, mix: ['call', 'spot', 'call', 'skip', 'call', 'stop'] },
  { id: 2, det: 'trend', steps: S_trend, tfs: M, mix: ['speed', 'call', 'spot', 'call', 'skip', 'call'] },
  { id: 3, det: 'sr', steps: S_sr, tfs: M, mix: ['call', 'spot', 'call', 'stop', 'callL', 'skip'] },
  { id: 4, det: 'tlbreak', steps: S_tlbreak, tfs: M, mix: ['spot', 'call', 'skip', 'call', 'stop', 'callL'] },
  { id: 5, det: 'double', steps: S_double, tfs: M, mix: ['call', 'spot', 'stop', 'call', 'skip', 'callL'], minR: 0.5, maxR: 5 },
  { id: 6, det: 'choch', steps: S_choch, tfs: M, mix: ['spot', 'call', 'stop', 'call', 'skip', 'callL'], maxR: 5 },
  { id: 7, det: 'sd', steps: S_sd, tfs: M, mix: ['call', 'spot', 'skip', 'call', 'stop', 'callL'] },
  { id: 8, det: 'fvg', steps: S_fvg, tfs: M, mix: ['spot', 'call', 'stop', 'call', 'skip', 'callL'], maxR: 4 },
  { id: 9, det: 'smc', steps: S_smc, tfs: M, mix: ['call', 'spot', 'skip', 'call', 'stop', 'callL'], maxR: 5 },
  { id: 10, det: 'fib', steps: S_fib, tfs: M, mix: ['spot', 'call', 'stop', 'call', 'skip', 'callL'], maxR: 6 },
  { id: 11, det: 'topdown', steps: S_topdown, tfs: ['h1'], mix: ['call', 'skip', 'call', 'stop', 'callL'] },
  { id: 12, det: 'breakout', steps: S_breakout, tfs: M, mix: ['call', 'spot', 'skip', 'call', 'stop', 'callL'] },
  { id: 13, det: 'meanrev', steps: S_meanrev, tfs: M, mix: ['call', 'stop', 'call', 'skip', 'callL'], rrMin: 1 },
  { id: 14, det: 'momentum', steps: S_momentum, tfs: M, mix: ['spot', 'call', 'skip', 'call', 'stop', 'callL'] },
  { id: 15, det: 'orb', steps: S_orb, tfs: ['m15'], mix: ['call', 'spot', 'skip', 'call', 'stop', 'callL'], maxR: 5 },
  { id: 16, det: 'scalp', steps: S_scalp, tfs: ['m5'], mix: ['call', 'skip', 'call', 'stop', 'callL'], rrMin: 1.5 },
  { id: 17, det: 'swing', steps: S_swing, tfs: ['h4'], mix: ['call', 'skip', 'call', 'stop', 'callL'], rrMin: 3, maxR: 5 },
  { id: 18, det: 'atr', steps: S_atr, tfs: M, mix: ['call', 'skip', 'call', 'call', 'callL'], check: 'atr', minR: 1.5, maxR: 2.5 },
  { id: 19, det: 'regime', steps: S_regime, tfs: M, mix: ['call', 'skip', 'call', 'stop', 'callL'] },
];
const BOSS = [
  { id: 101, from: [1, 2, 3, 4, 5], mix: ['speed', 'call', 'spot', 'skip', 'call', 'spot', 'stop', 'callL'] },
  { id: 102, from: [6, 7, 8], mix: ['spot', 'call', 'skip', 'call', 'spot', 'stop', 'skip', 'callL'] },
  { id: 103, from: [9, 10, 11], mix: ['call', 'spot', 'skip', 'call', 'stop', 'spot', 'skip', 'callL'] },
  { id: 104, from: [12, 13, 14, 15, 16, 17], mix: ['call', 'skip', 'spot', 'call', 'stop', 'skip', 'call', 'callL'] },
];
const CAP = { call: 18, callL: 8, spot: 14, stop: 12, skip: 14 };
function buildPools(P, L) {
  const out = { call: [], callL: [], spot: [], stop: [], skip: [] };
  for (const kind of Object.keys(out)) {
    const perSym = {};
    for (let n = 0; n < CAP[kind] * 3 && out[kind].length < CAP[kind]; n++) {
      const r = kind === 'callL' ? takeFrom(P.losses, null, (c) => mkCall(c, L)) : chartRound(kind, P, L, perSym, false);
      if (!r) break;
      out[kind].push(r);
      Object.keys(perSym).forEach((k) => { if (perSym[k] >= 2) perSym[k] = 0; }); // allow more per market once the others had a turn
    }
  }
  return out;
}
const LEVELS = {};
const statsById = {};
for (const L of SPEC_L) {
  CUR = L.id; const P = pool(L); statsById[L.id] = P.stats;
  const pools = buildPools(P, L);
  LEVELS[L.id] = { id: L.id, mix: L.mix.map((k) => ({ k: k === 'callL' ? 'call' : k, loss: k === 'callL' || undefined, from: L.id })), stats: P.stats, pools };
  console.error(`L${L.id} ${L.det}: ${Object.entries(pools).map(([k, v]) => `${k} ${v.length}`).join(', ')} | n ${P.stats.n} win ${pct(P.stats.win)} exp ${P.stats.exp}`);
}
for (const B of BOSS) LEVELS[B.id] = { id: B.id, boss: true, mix: B.mix.map((k, j) => ({ k: k === 'callL' ? 'call' : k, loss: k === 'callL' || undefined, from: B.from[j % B.from.length] })) };
const Q = quantLevels(statsById);
for (const id of [20, 21, 22, 23, 24]) {
  Q[id].forEach((q, i) => { q.id = `${id}-q${i}`; });
  LEVELS[id] = { id, quant: Q[id], mix: Q[id].map((q, i) => ({ k: q.kind, q: i, from: id })) };
}
LEVELS[105] = { id: 105, boss: true, mix: [{ k: 'calc', q: 1, from: 20 }, { k: 'skip', from: 18 }, { k: 'sim', q: 0, from: 21 }, { k: 'call', from: 19 }, { k: 'calc', q: 0, from: 22 }, { k: 'calc', q: 1, from: 23 }, { k: 'skip', from: 13 }, { k: 'calc', q: 2, from: 24 }] };
const out = { version: 1, built: new Date().toISOString(), levels: LEVELS, speed: mkSpeed() };
const file = path.join(__dirname, '..', 'data', 'school', 'pools.json.gz');
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, zlib.gzipSync(JSON.stringify(out)));
console.error(`speed items ${out.speed.length} · wrote ${file} (${fs.statSync(file).size} bytes)`);
