'use strict';

// Chart School grading. Pure functions: a round spec (with its answers), the
// player's answer and the time it took go in; points, hearts and the reveal
// come out. Points per round: call 300, spot 200, stop 250, skip 250,
// speed 250, quant 150.

const K = require('./candles');

const LIMITS = { read: 10000, plan: 45000, spot: 15000, stop: 20000, skip: 20000, speedItem: 4000, calc: 30000, sim: 45000 };
const GRACE = 2500; // network and render slack on every timer
const MAX = { call: 300, spot: 200, stop: 250, skip: 250, speed: 250, calc: 150, sim: 150 };

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const num = (x) => (Number.isFinite(Number(x)) ? Number(x) : null);

// ---- call it: the read, then the plan's three checks ----
function gradeCall(spec, ans, elapsedMs, ctx) {
  const { entry, future } = ctx;
  const dir = ans && (ans.dir === 1 || ans.dir === -1) ? ans.dir : 0;
  const readMs = clamp(num(ans && ans.readMs) ?? LIMITS.read, 0, elapsedMs);
  const inTime = dir !== 0 && readMs <= LIMITS.read + GRACE && elapsedMs <= LIMITS.read + LIMITS.plan + GRACE * 2;
  const readOk = inTime && dir === spec.dir;
  const speed = readOk ? Math.round(50 * clamp(1 - readMs / LIMITS.read, 0, 1)) : 0;
  const out = { readOk, dir: inTime ? dir : 0, speed, checks: [], trade: null };
  const p = ans && ans.plan;
  if (inTime && p) {
    const sl = num(p.sl); const tp = num(p.tp); const lots = num(p.lots);
    const valid = sl != null && tp != null && lots > 0 && (dir > 0 ? sl < entry && tp > entry : sl > entry && tp < entry);
    if (valid) {
      const atrv = spec.atr; const risk$ = Math.abs(entry - sl) * lots * ctx.contract; const rr = Math.abs(tp - entry) / Math.abs(entry - sl);
      const same = dir === spec.dir; const bs = spec.book.stop;
      if (spec.check === 'atr') {
        const a = Math.abs(entry - sl) / atrv; const ok = a >= 1.5 && a <= 3;
        out.checks.push({ key: 'atr', ok, value: K.r(a, 1) });
      } else {
        const beyond = same && (dir > 0 ? sl <= bs + atrv * 0.12 && sl >= bs - atrv * 3 : sl >= bs - atrv * 0.12 && sl <= bs + atrv * 3);
        const tight = same && (dir > 0 ? sl > bs : sl < bs);
        out.checks.push({ key: 'structure', ok: beyond, same, tight });
      }
      const need = spec.rrMin || 2;
      out.checks.push({ key: 'rr', ok: rr >= need - 0.05, value: K.r(rr, 2), need });
      out.checks.push({ key: 'risk', ok: risk$ <= ctx.balance * 0.02 + 0.01, value: K.r(risk$, 2), pct: K.r((risk$ / ctx.balance) * 100, 1) });
      const res = K.walk(future, dir, entry, sl, tp);
      out.trade = { dir, entry, sl, tp, lots, res, pnl: K.r((res.price - entry) * dir * lots * ctx.contract, 2) };
    }
  }
  const pts = (readOk ? 100 + speed : 0) + out.checks.filter((c) => c.ok).length * 50;
  return { ...out, pts, max: MAX.call, ok: readOk, heart: !readOk };
}

// ---- spot it: a tap on the chart ----
function gradeSpot(spec, ans, elapsedMs) {
  const t = spec.target; const tol = spec.atr * 0.3;
  const i = num(ans && ans.i); const p = num(ans && ans.p);
  const inTime = elapsedMs <= LIMITS.spot + GRACE && i != null && p != null;
  let ok = false; let near = false;
  if (inTime) {
    ok = (t.i1 == null || (i >= t.i1 - 1 && i <= t.i2 + 1)) && p >= t.lo - tol && p <= t.hi + tol;
    near = !ok && (t.i1 == null || (i >= t.i1 - 4 && i <= t.i2 + 4)) && p >= t.lo - tol * 3 && p <= t.hi + tol * 3;
  }
  const pts = ok ? 150 + Math.round(50 * clamp(1 - elapsedMs / LIMITS.spot, 0, 1)) : near ? 60 : 0;
  return { ok, near, pts, max: MAX.spot, heart: !ok && !near, target: t };
}

// ---- place the stop: direction given, the player picks the stop ----
function gradeStop(spec, ans, elapsedMs, ctx) {
  const { entry, future } = ctx; const d = spec.dir; const bs = spec.book.stop; const a = spec.atr;
  let sl = num(ans && ans.sl);
  if (sl == null || elapsedMs > LIMITS.stop + GRACE || (d > 0 ? sl >= entry : sl <= entry)) sl = entry - d * a * 0.4; // no answer: the starting line
  const beyond = d > 0 ? sl <= bs + a * 0.12 : sl >= bs - a * 0.12;
  const tooWide = beyond && Math.abs(sl - bs) > a * 1.5;
  const pts = beyond && !tooWide ? 250 : tooWide ? 120 : 0;
  const lots = Math.max(ctx.chips[0], Math.floor(((ctx.balance * 0.01) / (Math.abs(entry - sl) * ctx.contract)) * 100) / 100);
  const res = K.walk(future, d, entry, sl, spec.book.target);
  return { ok: beyond, beyond, tooWide, pts, max: MAX.stop, heart: !beyond, trade: { dir: d, entry, sl, tp: spec.book.target, lots, res, pnl: K.r((res.price - entry) * d * lots * ctx.contract, 2) } };
}

// ---- take or skip a trader's pitch ----
function gradeSkip(spec, ans, elapsedMs) {
  const take = Boolean(ans && ans.take) && elapsedMs <= LIMITS.skip + GRACE;
  const good = !spec.pitch.flaw; const ok = take === good;
  return { ok, take, good, flaw: spec.pitch.flaw, pts: ok ? 250 : 0, max: MAX.skip, heart: !ok };
}

// ---- quant multiple choice ----
function gradeChoice(spec, ans, elapsedMs) {
  const lim = spec.kind === 'sim' ? LIMITS.sim : LIMITS.calc;
  const o = num(ans && ans.option);
  const ok = o === spec.answer && elapsedMs <= lim + GRACE;
  const pts = ok ? 120 + Math.round(30 * clamp(1 - elapsedMs / lim, 0, 1)) : 0;
  return { ok, pts, max: MAX[spec.kind], heart: !ok, answer: spec.answer };
}

// stars for a finished level: 1 = finished, 2 = 60% of the score, 3 = 80%
function starsFor(score, max, failed) {
  if (failed) return 0;
  const share = max ? score / max : 0;
  return share >= 0.8 ? 3 : share >= 0.6 ? 2 : 1;
}

module.exports = { LIMITS, GRACE, MAX, gradeCall, gradeSpot, gradeStop, gradeSkip, gradeChoice, starsFor };
