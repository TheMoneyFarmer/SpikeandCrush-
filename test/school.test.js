'use strict';

// Chart School: pools, accuracy of every chart's lesson, grading, unlocks and
// what the player may see before answering.
const test = require('node:test');
const assert = require('node:assert');
const K = require('../server/school/candles');
const content = require('../server/school/content');
const G = require('../server/school/grade');
const service = require('../server/school/service');

const P = content.pools();
const allCharts = () => {
  const out = [];
  for (const L of Object.values(P.levels)) for (const arr of Object.values(L.pools || {})) for (const c of arr) out.push(c);
  return out;
};

test('every level on the path has rounds, and chart levels have full pools', () => {
  for (const id of content.ORDER) {
    const L = P.levels[id];
    assert.ok(L && L.mix.length >= 4, `level ${id} has rounds`);
    if (L.pools) assert.ok(L.pools.call.length >= 8 && L.pools.callL.length >= 4, `level ${id} has call pools`);
  }
  assert.ok(P.speed.length >= 30, 'speed read has a pool');
});

test('a chart is rebuilt at play time with 150 candles of history and the future after it', () => {
  for (const c of allCharts().slice(0, 60)) {
    const v = K.views(c.sym, c.tf, c.at, c.fut);
    assert.strictEqual(v.past.length, K.HIST);
    assert.ok(v.future.length >= 30);
  }
});

test('trendlines fit the candles: none cuts through the line between its anchors and the decision', () => {
  let checked = 0;
  for (const c of allCharts()) {
    const anns = [...(c.pre || []), ...((c.steps || []).flatMap((s) => s.ann))].filter((a) => a.t === 'trendline');
    if (!anns.length) continue;
    const v = K.views(c.sym, c.tf, c.at, 1); const bars = v.past;
    for (const a of anns) {
      const sl = (a.p2 - a.p1) / (a.i2 - a.i1);
      const breakLevel = /^4-/.test(c.id); // level 4 lines are broken on purpose after their anchors
      const floor = breakLevel ? (a.p2 < a.p1 ? -1 : 1) : (a.p2 > a.p1 ? 1 : -1);
      const end = breakLevel ? a.i2 + 2 : bars.length - 1;
      for (let i = a.i1; i <= Math.min(end, bars.length - 1); i++) {
        const line = a.p1 + sl * (i - a.i1);
        const cut = floor > 0 ? (line - bars[i][3]) / c.atr : (bars[i][2] - line) / c.atr;
        assert.ok(cut <= 0.3, `${c.id}: a candle cuts ${cut.toFixed(2)} ATR through the trendline`);
      }
      checked++;
    }
  }
  assert.ok(checked > 50, `checked ${checked} trendlines`);
});

test('order blocks are the opposite colour to the move', () => {
  for (const c of allCharts()) {
    for (const a of (c.steps || []).flatMap((s) => s.ann)) {
      if (a.t !== 'zone' || a.name !== 'Order block (OB)') continue;
      const bar = K.views(c.sym, c.tf, c.at, 1).past[a.i];
      const up = a.z === 'demand';
      assert.ok(up ? bar[4] < bar[1] : bar[4] > bar[1], `${c.id}: order block candle has the wrong colour`);
    }
  }
});

test('annotations stay inside the chart the player sees', () => {
  for (const c of allCharts()) {
    for (const a of [...(c.pre || []), ...((c.steps || []).flatMap((s) => s.ann))]) {
      for (const k of ['i', 'i1', 'i2']) if (a[k] != null) assert.ok(a[k] >= 0 && a[k] < K.HIST, `${c.id}: ${a.t}.${k}=${a[k]} is off the chart`);
    }
  }
});

test('the question sent to the player carries no answer', () => {
  for (const id of content.ORDER) {
    for (const r of content.draw(id)) {
      const q = JSON.stringify(content.question(r));
      assert.ok(!/"book"|"flaw"|"answer"|"explain"|"steps"|"ans"|"how"/.test(q), `level ${id} ${r.kind} leaks an answer`);
      if (r.kind === 'call' || r.kind === 'stop' || r.kind === 'skip' || r.kind === 'spot') assert.ok(!('future' in content.question(r)));
    }
  }
});

test('textbook answers grade as right, and the opposite call costs a heart', () => {
  const r = P.levels[1].pools.call[0];
  const c = content.chartFor({ ...r, kind: 'call' });
  const ctx = { entry: c.entry, future: c.future, contract: c.chart.contract, chips: c.chart.chips, balance: 10000 };
  const good = G.gradeCall(r, { dir: r.dir, readMs: 2000, plan: { sl: r.book.stop, tp: r.book.target, lots: c.chart.chips[0] } }, 6000, ctx);
  assert.ok(good.readOk && !good.heart && good.checks.every((x) => x.ok), JSON.stringify(good.checks));
  assert.ok(good.pts >= 250);
  const bad = G.gradeCall(r, { dir: -r.dir, readMs: 2000 }, 6000, ctx);
  assert.ok(!bad.readOk && bad.heart && bad.pts === 0);
  const late = G.gradeCall(r, { dir: r.dir, readMs: 20000 }, 20000, ctx);
  assert.ok(!late.readOk, 'a call after the 10 seconds does not count');
  const tight = G.gradeCall(r, { dir: r.dir, readMs: 1000, plan: { sl: c.entry - r.dir * Math.abs(c.entry - r.book.stop) * 0.3, tp: r.book.target, lots: c.chart.chips[0] } }, 5000, ctx);
  assert.ok(!tight.checks.find((x) => x.key === 'structure').ok, 'a stop inside the structure fails the check');
});

test('spot, stop and skip grading', () => {
  const s = P.levels[8].pools.spot[0];
  const t = s.target;
  assert.ok(G.gradeSpot(s, { i: t.i1 == null ? 100 : t.i1, p: (t.lo + t.hi) / 2 }, 3000).ok);
  assert.ok(G.gradeSpot(s, { i: 2, p: t.hi + s.atr * 20 }, 3000).heart);
  const st = P.levels[3].pools.stop[0]; const c = content.chartFor({ ...st, kind: 'stop' });
  const ctx = { entry: c.entry, future: c.future, contract: c.chart.contract, chips: c.chart.chips, balance: 10000 };
  assert.strictEqual(G.gradeStop(st, { sl: st.book.stop }, 4000, ctx).pts, 250);
  assert.ok(G.gradeStop(st, { sl: c.entry - st.dir * st.atr * 0.2 }, 4000, ctx).heart, 'a stop inside the structure costs a heart');
  const sk = P.levels[1].pools.skip.find((x) => x.pitch.flaw);
  assert.ok(G.gradeSkip(sk, { take: false }, 3000).ok);
  assert.ok(!G.gradeSkip(sk, { take: true }, 3000).ok);
});

test('stars: 1 = finished, 2 = 60%, 3 = 80%, 0 when out of hearts', () => {
  assert.strictEqual(G.starsFor(500, 1000, false), 1);
  assert.strictEqual(G.starsFor(600, 1000, false), 2);
  assert.strictEqual(G.starsFor(800, 1000, false), 3);
  assert.strictEqual(G.starsFor(900, 1000, true), 0);
});

test('unlocks need 2 stars on the level before; a boss needs 2 stars on its whole tier', () => {
  const prog = new Map();
  assert.strictEqual(service.requirement(prog, 1), null);
  assert.deepStrictEqual(service.requirement(prog, 2), { prev: 1, have: 0, of: 2 });
  prog.set(1, { best_stars: 1 });
  assert.ok(service.requirement(prog, 2), 'one star is not enough');
  prog.set(1, { best_stars: 2 });
  assert.strictEqual(service.requirement(prog, 2), null);
  [2, 3, 4].forEach((id) => prog.set(id, { best_stars: 3 }));
  assert.deepStrictEqual(service.requirement(prog, 101), { boss: true, have: 4, of: 5 });
  prog.set(5, { best_stars: 2 });
  assert.strictEqual(service.requirement(prog, 101), null);
  assert.ok(service.requirement(prog, 6), 'the next tier waits for the boss');
  prog.set(101, { best_stars: 2 });
  assert.strictEqual(service.requirement(prog, 6), null);
});

test('quant pictures hide the answer until the reveal', () => {
  const q = content.question({ ...P.levels[20].quant[0], kind: 'calc' });
  assert.ok(q.viz.items.every((x) => x[1] == null));
  const sc = content.question({ ...P.levels[23].quant[0], kind: 'calc' });
  assert.strictEqual(sc.viz.r, null);
});
