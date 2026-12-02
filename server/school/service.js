'use strict';

// Chart School service: plays (runs), unlocks, saved progress, the practice
// balance, coins for stars and the weekly board.
// Tables (supabase/migrations/20261202100000_chart_school.sql): school_state,
// school_progress, school_weekly, school_chart_blocks. Coins go through the
// ledger (db.creditCoins) with one-time keys; they have no cash value. The
// practice balance is play money for learning and is never paid out.

const crypto = require('crypto');
const db = require('../database');
const content = require('./content');
const G = require('./grade');

const START_BALANCE = 10000;
const NEED = 2; // stars on the level before to unlock the next one
const STAR_COINS = { 1: 5, 2: 10, 3: 20 };
const BOSS_COINS = 50;
const RUN_TTL_MS = 3 * 60 * 60 * 1000;
const sb = () => db.client();
const TF_LABEL = { m5: '5m', m15: '15m', h1: '1h', h4: '4h', d1: 'daily' };
const today = () => new Date().toISOString().slice(0, 10);
function weekStart(d = new Date()) { const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); const dow = (x.getUTCDay() + 6) % 7; x.setUTCDate(x.getUTCDate() - dow); return x.toISOString().slice(0, 10); }

// ---------- saved state ----------
async function getState(playerId) {
  const { data, error } = await sb().from('school_state').select('*').eq('player_id', playerId).maybeSingle();
  if (error) throw error;
  return data || { player_id: playerId, practice_balance: START_BALANCE, total_score: 0, streak: 0, streak_day: null };
}
async function saveState(playerId, patch) {
  const { error } = await sb().from('school_state').upsert({ player_id: playerId, ...patch, updated_at: new Date().toISOString() }, { onConflict: 'player_id' });
  if (error) throw error;
}
async function progress(playerId) {
  const { data, error } = await sb().from('school_progress').select('level_id, best_stars, best_score, plays').eq('player_id', playerId);
  if (error) throw error;
  return new Map((data || []).map((r) => [r.level_id, r]));
}
function starsOf(prog, id) { return (prog.get(id) || {}).best_stars || 0; }

// Unlocks: the first level is open; every next level needs NEED stars on the
// one before; a boss needs NEED stars on every level of its tier; the next
// tier opens once the boss has NEED stars.
function requirement(prog, id) {
  const i = content.ORDER.indexOf(id); if (i < 0) return { missing: 'unknown' };
  if (i === 0) return null;
  if (content.BOSSES.has(id)) {
    const ids = content.tierOf(id).filter((x) => x !== id);
    const done = ids.filter((x) => starsOf(prog, x) >= NEED).length;
    return done >= ids.length ? null : { boss: true, have: done, of: ids.length };
  }
  const prev = content.ORDER[i - 1]; const st = starsOf(prog, prev);
  return st >= NEED ? null : { prev, have: st, of: NEED };
}

let blockCache = { at: 0, set: new Set() };
async function blocked() {
  if (Date.now() - blockCache.at < 60000) return blockCache.set;
  const { data, error } = await sb().from('school_chart_blocks').select('chart_id');
  if (!error) blockCache = { at: Date.now(), set: new Set((data || []).map((r) => r.chart_id)) };
  return blockCache.set;
}
function clearBlockCache() { blockCache = { at: 0, set: new Set() }; }

// ---------- home ----------
async function home(playerId) {
  const [state, prog] = await Promise.all([getState(playerId), progress(playerId)]);
  const levels = content.levelList().map((l) => ({ ...l, stars: starsOf(prog, l.id), best: (prog.get(l.id) || {}).best_score || 0, locked: requirement(prog, l.id) }));
  const board = await weekly(playerId);
  return { balance: Number(state.practice_balance), totalScore: state.total_score, streak: streakNow(state), levels, board, need: NEED, startBalance: START_BALANCE };
}
function streakNow(state) {
  if (!state.streak_day) return 0;
  const y = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  return state.streak_day === today() || state.streak_day === y ? state.streak : 0;
}
async function weekly(playerId) {
  const week = weekStart();
  const { data, error } = await sb().from('school_weekly').select('player_id, score, players!inner(username, is_persona)').eq('week', week).eq('players.is_persona', false).order('score', { ascending: false }).limit(20);
  if (error) throw error;
  const top = (data || []).map((r, i) => ({ rank: i + 1, name: r.players.username, score: r.score, me: r.player_id === playerId }));
  let me = top.find((x) => x.me) || null;
  if (!me) {
    const { data: mine } = await sb().from('school_weekly').select('score').eq('week', week).eq('player_id', playerId).maybeSingle();
    if (mine) { const { count } = await sb().from('school_weekly').select('player_id', { count: 'exact', head: true }).eq('week', week).gt('score', mine.score); me = { rank: (count || 0) + 1, score: mine.score, me: true }; }
  }
  return { week, top, me };
}

// ---------- runs ----------
const RUNS = new Map(); const RECENT = new Map();
function sweep() { const now = Date.now(); for (const [id, r] of RUNS) if (now - r.touched > RUN_TTL_MS) RUNS.delete(id); }
setInterval(sweep, 10 * 60 * 1000).unref();

function getRun(playerId, runId) {
  const run = RUNS.get(runId);
  if (!run || run.playerId !== playerId) { const e = new Error('This play has ended. Start the level again.'); e.status = 404; throw e; }
  run.touched = Date.now();
  return run;
}

async function start(playerId, levelId) {
  levelId = Number(levelId);
  const prog = await progress(playerId);
  const req = requirement(prog, levelId);
  if (req) { const e = new Error(req.missing === 'unknown' ? 'Unknown level' : 'This level is locked'); e.status = req.missing === 'unknown' ? 404 : 403; e.requirement = req; throw e; }
  for (const [id, r] of RUNS) if (r.playerId === playerId) RUNS.delete(id); // one play at a time
  const recent = new Set(RECENT.get(playerId) || []);
  const rounds = content.draw(levelId, { blocked: await blocked(), recent });
  if (!rounds.length) { const e = new Error('No charts available for this level right now'); e.status = 503; throw e; }
  RECENT.set(playerId, [...rounds.map((r) => r.id).filter(Boolean), ...recent].slice(0, 60));
  const state = await getState(playerId);
  const run = { id: crypto.randomUUID(), playerId, levelId, rounds, k: 0, hearts: 3, score: 0, max: rounds.reduce((s, r) => s + G.MAX[r.kind], 0), log: [], answered: false, sentAt: Date.now(), touched: Date.now(), balance: Number(state.practice_balance) || START_BALANCE, balance0: Number(state.practice_balance) || START_BALANCE, trades: new Map(), speed: null, done: false };
  RUNS.set(run.id, run);
  track('school_level_started', playerId, { level: levelId });
  return { run: summary(run), round: questionFor(run) };
}
function summary(run) { return { id: run.id, level: run.levelId, total: run.rounds.length, k: run.k, hearts: run.hearts, score: run.score, max: run.max, balance: run.balance }; }
function questionFor(run) {
  const r = run.rounds[run.k];
  const q = content.question(r);
  return { k: run.k, ...q, from: r.from };
}

function next(playerId, runId) {
  const run = getRun(playerId, runId);
  if (run.done) { const e = new Error('This play has ended.'); e.status = 409; throw e; }
  if (!run.answered) { const e = new Error('Answer this round first.'); e.status = 409; throw e; }
  run.k += 1; run.answered = false; run.sentAt = Date.now(); run.speed = null;
  return { run: summary(run), round: questionFor(run) };
}

async function answer(playerId, runId, k, ans) {
  const run = getRun(playerId, runId);
  if (run.done || run.answered || Number(k) !== run.k) { const e = new Error('That round is already answered.'); e.status = 409; throw e; }
  const r = run.rounds[run.k]; const elapsed = Date.now() - run.sentAt;
  let reveal;
  if (r.kind === 'speed') return speedAnswer(run, r, ans);
  if (r.kind === 'calc' || r.kind === 'sim') {
    const g = G.gradeChoice(r, ans, elapsed);
    reveal = { ...g, explain: r.explain, viz: r.viz || null, options: r.options };
    record(run, g, `Quant: ${r.q.slice(0, 70)}${r.q.length > 70 ? '...' : ''}`);
  } else {
    const ctxv = content.chartFor(r);
    const ctx = { entry: ctxv.entry, future: ctxv.future, contract: ctxv.chart.contract, chips: ctxv.chart.chips, balance: run.balance };
    const name = `${ctxv.chart.name} ${TF_LABEL[ctxv.chart.tf] || ctxv.chart.tf}`;
    const base = { steps: r.steps, future: ctxv.future, book: r.book ? { dir: r.dir, stop: r.book.stop, target: r.book.target, how: r.book.how, at: r.book.at } : null };
    if (r.kind === 'call') {
      const g = G.gradeCall(r, ans, elapsed, ctx);
      if (g.trade) run.trades.set(run.k, g.trade);
      reveal = { ...base, ...g };
      record(run, g, `Call it: ${name}, ${r.dir > 0 ? 'buy' : 'sell'}`);
    } else if (r.kind === 'spot') {
      const g = G.gradeSpot(r, ans, elapsed);
      reveal = { ...base, ...g, book: null };
      record(run, { ...g, ok: g.ok || g.near }, `Spot it: ${r.q.split(':')[0].replace(/^Tap the /, '').replace(/\.$/, '')}`);
    } else if (r.kind === 'stop') {
      const g = G.gradeStop(r, ans, elapsed, ctx);
      run.trades.set(run.k, g.trade);
      reveal = { ...base, ...g };
      record(run, g, `Stop: ${name}`);
    } else if (r.kind === 'skip') {
      const g = G.gradeSkip(r, ans, elapsed);
      reveal = { ...base, ...g, pitch: { ...r.pitch }, rrMin: r.rrMin || 2 };
      record(run, g, `Pitch: ${r.pitch.trader} ${r.pitch.dir > 0 ? 'buy' : 'sell'} (${g.good ? 'good plan' : 'flawed'})`);
    }
  }
  run.answered = true;
  const end = await maybeFinish(run);
  return { run: summary(run), reveal, end };
}
function record(run, g, label) {
  run.score += g.pts; if (g.heart) run.hearts -= 1;
  run.log.push({ ok: Boolean(g.ok), label, pts: g.pts });
}
async function speedAnswer(run, r, ans) {
  if (!run.speed) run.speed = { i: 0, right: 0, at: run.sentAt };
  const s = run.speed; const i = Number(ans && ans.item);
  if (i !== s.i) { const e = new Error('Out of order'); e.status = 409; throw e; }
  const late = Date.now() - s.at > G.LIMITS.speedItem + G.GRACE;
  const item = r.items[i]; const ok = !late && ans.v === item.ans;
  if (ok) s.right += 1;
  s.i += 1; s.at = Date.now();
  const reveal = { item: i, ok, ans: item.ans };
  if (s.i < r.items.length) return { run: summary(run), reveal };
  const pts = s.right * 25 + (s.right === r.items.length ? 50 : 0);
  record(run, { ok: s.right >= 5, pts, heart: s.right < 5 }, `Speed read: ${s.right} of ${r.items.length}`);
  run.answered = true;
  const end = await maybeFinish(run);
  return { run: summary(run), reveal: { ...reveal, done: true, right: s.right, total: r.items.length, pts }, end };
}

// a trade's result goes on the practice balance; closing early is allowed
async function settle(playerId, runId, k, closeAt) {
  const run = getRun(playerId, runId);
  const t = run.trades.get(Number(k));
  if (!t || t.settled) return { balance: run.balance, pnl: t ? t.pnl : 0 };
  const r = run.rounds[Number(k)];
  const ca = Number(closeAt);
  if (Number.isInteger(ca) && ca >= 1 && ca < t.res.at) {
    const { future } = content.chartFor(r);
    const price = future[ca - 1][4];
    t.res = { how: 'manual', at: ca, price }; t.pnl = Math.round((price - t.entry) * t.dir * t.lots * content.chartFor(r).chart.contract * 100) / 100;
  }
  t.settled = true; run.balance = Math.max(0, Math.round((run.balance + t.pnl) * 100) / 100);
  await saveState(playerId, { practice_balance: run.balance }).catch((e) => console.error('[school settle]', e.message));
  return { balance: run.balance, pnl: t.pnl, res: t.res };
}

async function maybeFinish(run) {
  const last = run.k + 1 >= run.rounds.length;
  if (run.hearts > 0 && !last) return null;
  run.done = true;
  for (const [, t] of run.trades) if (!t.settled) { t.settled = true; run.balance = Math.max(0, Math.round((run.balance + t.pnl) * 100) / 100); }
  const failed = run.hearts <= 0;
  const stars = G.starsFor(run.score, run.max, failed);
  const pid = run.playerId; const id = run.levelId;
  const [state, prog] = await Promise.all([getState(pid), progress(pid)]);
  const prev = prog.get(id) || { best_stars: 0, best_score: 0, plays: 0 };
  const bestStars = Math.max(prev.best_stars || 0, stars); const bestScore = Math.max(prev.best_score || 0, run.score);
  const now = new Date().toISOString();
  await sb().from('school_progress').upsert({ player_id: pid, level_id: id, best_stars: bestStars, best_score: bestScore, plays: (prev.plays || 0) + 1, first_at: prev.first_at || now, best_at: stars > (prev.best_stars || 0) || run.score > (prev.best_score || 0) ? now : prev.best_at || now, updated_at: now }, { onConflict: 'player_id,level_id' });
  // streak: one per calendar day with a finished play
  const d = today(); const y = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const streak = state.streak_day === d ? state.streak : state.streak_day === y ? state.streak + 1 : 1;
  await saveState(pid, { practice_balance: run.balance, total_score: (state.total_score || 0) + run.score, streak, streak_day: d });
  // weekly board
  const week = weekStart();
  const { data: wk } = await sb().from('school_weekly').select('score').eq('week', week).eq('player_id', pid).maybeSingle();
  await sb().from('school_weekly').upsert({ week, player_id: pid, score: ((wk && wk.score) || 0) + run.score, updated_at: now }, { onConflict: 'week,player_id' });
  // coins: first time reaching each star on a level, and beating a boss
  let coins = 0; const awards = [];
  for (let s = (prev.best_stars || 0) + 1; s <= stars; s++) {
    const c = await db.creditCoins(pid, STAR_COINS[s], { type: 'school_stars', idempotencyKey: `school:stars:${pid}:${id}:${s}` }).catch(() => null);
    if (c && !c.duplicate) { coins += STAR_COINS[s]; }
  }
  if (content.BOSSES.has(id) && stars >= NEED) {
    const c = await db.creditCoins(pid, BOSS_COINS, { type: 'school_boss', idempotencyKey: `school:boss:${pid}:${id}` }).catch(() => null);
    if (c && !c.duplicate) { coins += BOSS_COINS; awards.push('boss'); }
  }
  prog.set(id, { ...prev, best_stars: bestStars });
  const i = content.ORDER.indexOf(id); const nextId = content.ORDER[i + 1] || null;
  const nextLock = nextId ? requirement(prog, nextId) : null;
  track(failed ? 'school_level_failed' : 'school_level_finished', pid, { level: id, stars, score: run.score });
  setTimeout(() => RUNS.delete(run.id), 60000).unref();
  return { stars, failed, score: run.score, max: run.max, coins, awards, log: run.log, balance: run.balance, balance0: run.balance0, streak, totalScore: (state.total_score || 0) + run.score, next: nextId, nextLocked: nextLock, newBest: stars > (prev.best_stars || 0) };
}

let trackFn = () => {};
function setTracker(fn) { trackFn = fn; }
function track(name, playerId, props) { try { trackFn(name, { userId: playerId, mode: 'school', props }); } catch (e) { /* analytics never blocks play */ } }

async function resetBalance(playerId) { await saveState(playerId, { practice_balance: START_BALANCE }); return { balance: START_BALANCE }; }

module.exports = { home, start, next, answer, settle, resetBalance, requirement, weekStart, setTracker, clearBlockCache, NEED, STAR_COINS, BOSS_COINS, START_BALANCE, _runs: RUNS };
