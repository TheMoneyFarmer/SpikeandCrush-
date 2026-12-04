'use strict';

// Chart School, the Learn page (client/learn.html). Levels from the first
// candle to quant on real charts. The server draws every play, sends each
// chart only up to the decision, grades the answer and only then reveals the
// lesson and what happened next (server/school). This file draws the charts,
// runs the timers, music and lessons, and shows what the server decided.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const money = (v, sign) => `${sign && v > 0 ? '+' : v < 0 ? '-' : ''}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: Math.abs(v) < 1000 ? 2 : 0, maximumFractionDigits: Math.abs(v) < 1000 ? 2 : 0 })}`;
  const fmtP = (p, dec) => Number(p).toLocaleString('en-US', { minimumFractionDigits: dec > 2 ? 4 : dec, maximumFractionDigits: dec > 2 ? 5 : dec });
  const TFL = { m5: '5m', m15: '15m', h1: '1h', h4: '4h', d1: 'D' };
  const STAR = 'M12 2.5l2.9 6 6.6.8-4.9 4.6 1.3 6.5L12 17.2l-5.9 3.2 1.3-6.5L2.5 9.3l6.6-.8z';
  const starSvg = (s) => `<svg viewBox="0 0 24 24" width="${s}" height="${s}" aria-hidden="true"><path d="${STAR}" fill="currentColor"/></svg>`;
  const heartSvg = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M12 21s-7.5-4.6-9.6-9.2C1 8.6 3 5 6.6 5c2.1 0 3.5 1.2 4.4 2.5C11.9 6.2 13.3 5 15.4 5 19 5 21 8.6 19.6 11.8 17.5 16.4 12 21 12 21z"/></svg>';
  const noteSvg = (on) => on ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg>' : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/><path d="M3 3l18 18"/></svg>';

  let C = {};
  function readColors() { const s = getComputedStyle(document.getElementById('cs')); const v = (n) => s.getPropertyValue(n).trim(); C = { on: v('--on'), body: v('--body'), mute: v('--mute'), hair: v('--hair'), hair2: v('--hair2'), blue: v('--blue'), link: v('--link'), spike: v('--spike'), crush: v('--crush'), gold: v('--gold'), chart: v('--chart'), font: v('--font'), mono: v('--mono') }; }
  readColors();
  const rgba = (col, a) => { const m = String(col).match(/^#([0-9a-f]{6})$/i); if (!m) return col; const n = parseInt(m[1], 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };

  // only the music switch is kept in the browser; progress lives on the server
  const store = {
    get(k, d) { try { const v = localStorage.getItem('cs:' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('cs:' + k, JSON.stringify(v)); } catch (e) { /* private mode */ } },
  };
  const P = { music: store.get('music', true) };
  const save = () => { store.set('music', P.music); };

  // =====================================================================
  // Sound: a small procedural music loop and effects (voice comes later)
  // =====================================================================
  const Snd = (() => {
    let ctx = null; let master = null; let musicGain = null; let fxGain = null; let timer = null; let nextT = 0; let stepI = 0; let mode = 'calm';
    const BPM = 94; const S16 = 60 / BPM / 4;
    const CH = [[57, 60, 64, 67], [53, 57, 60, 64], [48, 52, 55, 59], [55, 59, 62, 65]]; // Am7 Fmaj7 Cmaj7 G7
    const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
    function init() {
      try {
        if (!ctx) {
          ctx = new (window.AudioContext || window.webkitAudioContext)();
          master = ctx.createGain(); master.gain.value = 0.9; master.connect(ctx.destination);
          musicGain = ctx.createGain(); musicGain.gain.value = P.music ? 0.22 : 0; musicGain.connect(master);
          fxGain = ctx.createGain(); fxGain.gain.value = 0.8; fxGain.connect(master);
        }
        if (ctx.state === 'suspended') ctx.resume();
        if (!timer) { nextT = ctx.currentTime + 0.1; timer = setInterval(sched, 40); }
      } catch (e) { /* no audio */ }
    }
    let noiseBuf = null;
    function noise() { if (noiseBuf) return noiseBuf; noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.3, ctx.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; return noiseBuf; }
    function voice(f, t, d, { type = 'triangle', g = 0.1, out = musicGain, lp = 0, to = 0 } = {}) {
      const o = ctx.createOscillator(); const gn = ctx.createGain(); o.type = type; o.frequency.setValueAtTime(f, t); if (to) o.frequency.exponentialRampToValueAtTime(to, t + d);
      gn.gain.setValueAtTime(0.0001, t); gn.gain.exponentialRampToValueAtTime(g, t + Math.min(0.08, d / 4)); gn.gain.exponentialRampToValueAtTime(0.0001, t + d);
      let node = o.connect(gn);
      if (lp) { const f2 = ctx.createBiquadFilter(); f2.type = 'lowpass'; f2.frequency.value = lp; node = gn.connect(f2); f2.connect(out); } else gn.connect(out);
      o.start(t); o.stop(t + d + 0.05); void node;
    }
    function hat(t, g) { const s = ctx.createBufferSource(); s.buffer = noise(); const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 7000; const gn = ctx.createGain(); gn.gain.setValueAtTime(g, t); gn.gain.exponentialRampToValueAtTime(0.0001, t + 0.05); s.connect(f).connect(gn).connect(musicGain); s.start(t); s.stop(t + 0.06); }
    function kick(t) { voice(110, t, 0.28, { type: 'sine', g: 0.5, to: 42 }); }
    function sched() {
      if (!ctx) return;
      while (nextT < ctx.currentTime + 0.15) {
        const s = stepI % 64; const bar = Math.floor(s / 16); const in16 = s % 16; const ch = CH[bar];
        if (in16 === 0) ch.forEach((m) => { voice(hz(m), nextT, S16 * 15, { type: 'sawtooth', g: 0.028, lp: mode === 'calm' ? 900 : 1500 }); voice(hz(m) * 1.004, nextT, S16 * 15, { type: 'triangle', g: 0.03 }); });
        if (in16 % 4 === 0) voice(hz(ch[0] - 24), nextT, S16 * 3.2, { type: 'sine', g: in16 === 0 ? 0.16 : 0.1 });
        if (mode !== 'calm') {
          if (in16 === 0 || in16 === 8 || (mode === 'tense' && (in16 === 4 || in16 === 12))) kick(nextT);
          if (in16 % 2 === 0) hat(nextT, in16 % 4 === 2 ? 0.06 : 0.025);
          if (mode === 'tense' && in16 % 2 === 1) hat(nextT, 0.015);
        }
        if (in16 === 6 || in16 === 14) voice(hz(ch[(in16 / 4 | 0) % 4] + 12), nextT, 0.22, { type: 'triangle', g: 0.025 });
        nextT += S16; stepI += 1;
      }
    }
    const fx = (f, d, o = {}) => { if (!ctx) return; voice(f, ctx.currentTime + (o.delay || 0), d, { ...o, out: fxGain }); };
    return {
      init,
      setMusic(on) { P.music = on; save(); if (musicGain) musicGain.gain.setTargetAtTime(on ? 0.22 : 0, ctx.currentTime, 0.2); },
      mode(m) { mode = m; },
      tick: (hot) => fx(hot ? 1320 : 990, 0.06, { type: 'square', g: hot ? 0.06 : 0.035 }),
      press: () => { fx(520, 0.12, { type: 'triangle', g: 0.18, to: 900 }); },
      place: () => { fx(300, 0.25, { type: 'sawtooth', g: 0.05, to: 1200, lp: 2400 }); },
      draw: () => fx(1500 + Math.random() * 300, 0.08, { type: 'sine', g: 0.05 }),
      candle: () => fx(1100 + Math.random() * 400, 0.025, { type: 'square', g: 0.012 }),
      right: () => [0, 4, 7, 12].forEach((s, j) => fx(523 * Math.pow(2, s / 12), 0.2, { delay: j * 0.06, g: 0.14 })),
      wrong: () => fx(230, 0.4, { type: 'sawtooth', g: 0.06, to: 100, lp: 1200 }),
      cash: () => [1319, 1568, 2093].forEach((f, j) => fx(f, 0.12, { type: 'square', g: 0.04, delay: j * 0.07 })),
      loss: () => fx(180, 0.5, { type: 'triangle', g: 0.2, to: 70 }),
      star: (n) => fx(784 * (1 + n * 0.12), 0.35, { g: 0.14 }),
    };
  })();
  window.addEventListener('pointerdown', () => Snd.init(), { passive: true });
  function paintMute() { ['muteHome', 'mutePlay'].forEach((id) => { const b = $(id); b.innerHTML = noteSvg(P.music); b.setAttribute('aria-label', P.music ? 'Turn music off' : 'Turn music on'); }); }
  ['muteHome', 'mutePlay'].forEach((id) => { $(id).onclick = () => { Snd.init(); Snd.setMusic(!P.music); paintMute(); }; });

  // =====================================================================
  // Chart: candles, timeframes, zoom/drag, lesson markup, draggable trade
  // =====================================================================
  const Chart = (() => {
    const box = $('chart'); const cv = box.querySelector('canvas');
    const self = { r: null, tf: null, n: 100, off: 0, reveal: 0, steps: 0, stepP: 1, trade: null, editable: false, showIdea: false, onTrade: null, exit: null };
    let W = 0; let H = 0; let g = null; let scale = null; let frozen = null;
    function fit() { const rc = box.getBoundingClientRect(); const dpr = Math.min(2, window.devicePixelRatio || 1); W = rc.width; H = rc.height; cv.width = Math.max(1, Math.round(W * dpr)); cv.height = Math.max(1, Math.round(H * dpr)); g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); }
    const defN = () => (box.clientWidth < 560 ? 72 : 110);
    self.load = (r) => {
      self.r = r; self.reveal = 0; self.steps = 0; self.stepP = 1; self.trade = null; self.editable = false; self.showIdea = false; self.exit = null; self.off = 0; self.n = defN(); self.pitch = null; self.spot = null;
      $('cSym').innerHTML = `${esc(r.name)}<small>${new Date(r.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}</small>`;
      $('cTfs').innerHTML = (r.tfs || ['m15', 'h1', 'h4', 'd1']).map((k) => `<button type="button" data-tf="${k}" aria-pressed="${k === r.tf}">${TFL[k]}</button>`).join('');
      $('cTfs').querySelectorAll('[data-tf]').forEach((b) => { b.onclick = () => self.setTf(b.dataset.tf); });
      self.setTf(r.tf);
    };
    self.setTf = (tf) => {
      self.tf = tf; self.off = 0;
      $('cTfs').querySelectorAll('[data-tf]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tf === tf)));
      const note = $('tfnote'); note.hidden = tf === self.r.tf; note.textContent = `Viewing ${TFL[tf]}. The trade is on the ${TFL[self.r.tf]}.`;
      self.draw();
    };
    self.base = () => self.tf === self.r.tf;
    self.bars = () => { const v = self.r.views[self.tf]; return self.base() ? v.slice(0, self.r.freeze + 1 + self.reveal) : v; };
    self.focusSetup = () => {
      // zoom so the whole lesson fits on screen
      let mi = self.r.freeze;
      for (const st of [...(self.r.steps || []), { ann: self.r.pre || [] }]) for (const o of st.ann) { for (const k of ['i', 'i1', 'i2']) if (o[k] !== undefined && o[k] >= 0) mi = Math.min(mi, o[k]); }
      self.n = Math.max(50, Math.min(150, self.r.freeze - mi + 14)); self.off = 0;
    };
    $('chart').parentElement.querySelectorAll('[data-z]').forEach((b) => { b.onclick = () => { const z = Number(b.dataset.z); if (!z) { self.n = defN(); self.off = 0; } else self.n = Math.max(25, Math.min(150, Math.round(self.n * (z > 0 ? 0.75 : 1.33)))); self.draw(); }; });
    box.addEventListener('wheel', (e) => { e.preventDefault(); self.n = Math.max(25, Math.min(150, Math.round(self.n * (e.deltaY > 0 ? 1.12 : 0.89)))); self.draw(); }, { passive: false });
    // pointer: drag a trade line when near one, otherwise pan
    let drag = null;
    const lineAt = (yy) => {
      if (!self.editable || !self.trade || !scale) return null;
      const tol = box.clientWidth < 560 ? 22 : 14;
      const ds = Math.abs(yy - scale.y(self.trade.sl)); const dt = Math.abs(yy - scale.y(self.trade.tp));
      if (self.slOnly) return ds <= tol ? 'sl' : null;
      if (Math.min(ds, dt) > tol) return null;
      return ds <= dt ? 'sl' : 'tp';
    };
    box.addEventListener('pointerdown', (e) => {
      const rc = box.getBoundingClientRect(); const yy = e.clientY - rc.top;
      const which = lineAt(yy);
      if (which) { drag = { line: which }; frozen = scale; box.classList.add('drag-line'); } else drag = { x: e.clientX, y: e.clientY, off: self.off, moved: 0 };
      box.setPointerCapture(e.pointerId);
    });
    box.addEventListener('pointermove', (e) => {
      const rc = box.getBoundingClientRect(); const yy = e.clientY - rc.top;
      if (!drag) { box.classList.toggle('drag-line', !!lineAt(yy)); return; }
      if (drag.line) {
        const p = frozen.p(yy); const t = self.trade; const d = t.dir; const minGap = self.r.atr * 0.1;
        if (drag.line === 'sl') t.sl = d > 0 ? Math.min(p, t.entry - minGap) : Math.max(p, t.entry + minGap);
        else t.tp = d > 0 ? Math.max(p, t.entry + minGap) : Math.min(p, t.entry - minGap);
        if (self.onTrade) self.onTrade();
        self.draw(); return;
      }
      drag.moved = Math.max(drag.moved || 0, Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y));
      if (self.onTap && drag.moved < 8) return;
      const step = (W - 64) / (self.n + 14);
      self.off = Math.max(0, Math.min(self.bars().length - 20, drag.off + Math.round((e.clientX - drag.x) / step))); self.draw();
    });
    const end = () => { drag = null; frozen = null; box.classList.remove('drag-line'); self.draw(); };
    box.addEventListener('pointerup', (e) => {
      if (drag && !drag.line && (drag.moved || 0) < 8 && self.onTap && scale && self.base()) { const rc = box.getBoundingClientRect(); const xx = e.clientX - rc.left; const yy = e.clientY - rc.top; if (xx < scale.plotW) { const fn = self.onTap; end(); fn({ i: scale.idx(xx), p: scale.p(yy) }); return; } }
      end();
    });
    box.addEventListener('pointercancel', end);
    box.addEventListener('dblclick', () => { self.n = defN(); self.off = 0; self.draw(); });

    self.draw = () => {
      if (!self.r || box.offsetParent === null) return;
      fit();
      const r = self.r; const bars = self.bars(); const base = self.base(); const dec = r.dec;
      const AX = 66; const TB = 22; const plotW = W - AX; const plotH = H - TB;
      const padR = base ? 14 : 4;
      const lastIdx = Math.max(10, bars.length - 1 - self.off);
      const firstIdx = Math.max(0, lastIdx - self.n + 1);
      const step = plotW / (self.n + padR);
      const x = (i) => (i - firstIdx + 0.5) * step;
      let lo = Infinity; let hi = -Infinity;
      for (let i = firstIdx; i <= lastIdx; i++) { lo = Math.min(lo, bars[i][3]); hi = Math.max(hi, bars[i][2]); }
      const extra = [];
      const anns = base ? visibleAnns() : [];
      for (const o of anns) { if (o.p !== undefined) extra.push(o.p); if (o.lo !== undefined) extra.push(o.lo, o.hi); }
      if (self.trade) extra.push(self.trade.sl, self.trade.tp);
      if (self.pitch) extra.push(self.pitch.stop, self.pitch.target);
      if (self.spot && self.spot.show) extra.push(self.spot.target.lo, self.spot.target.hi);
      if (self.showIdea) extra.push(r.book.stop, r.book.target);
      const span0 = hi - lo;
      for (const p of extra) if (p > lo - span0 * 0.8 && p < hi + span0 * 0.8) { lo = Math.min(lo, p); hi = Math.max(hi, p); }
      const pad = (hi - lo) * 0.07; lo -= pad; hi += pad;
      if (frozen) { lo = frozen.lo; hi = frozen.hi; }
      const y = (p) => 10 + (1 - (p - lo) / (hi - lo || 1)) * (plotH - 20);
      scale = { lo, hi, y, p: (yy) => lo + (1 - (yy - 10) / (plotH - 20)) * (hi - lo), idx: (xx) => Math.round(firstIdx + xx / step - 0.5), plotW };
      g.clearRect(0, 0, W, H); g.fillStyle = C.chart; g.fillRect(0, 0, W, H);
      // grid
      const raw = (hi - lo) / 6; const mag = Math.pow(10, Math.floor(Math.log10(raw))); const nrm = raw / mag; const tick = (nrm < 1.5 ? 1 : nrm < 3 ? 2 : nrm < 7 ? 5 : 10) * mag;
      g.font = `11px ${C.mono}`; g.textBaseline = 'middle';
      for (let p = Math.ceil(lo / tick) * tick; p <= hi; p += tick) { const yy = Math.round(y(p)) + 0.5; g.strokeStyle = C.hair; g.lineWidth = 1; g.beginPath(); g.moveTo(0, yy); g.lineTo(plotW, yy); g.stroke(); g.fillStyle = C.mute; g.fillText(fmtP(p, dec), plotW + 6, yy); }
      const every = Math.max(1, Math.round(96 / step)); g.textBaseline = 'alphabetic';
      for (let i = firstIdx; i <= lastIdx; i++) {
        if ((i - firstIdx) % every) continue;
        const d = new Date(bars[i][0] * 1000);
        const lbl = self.tf === 'd1' || self.tf === 'h4' ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : self.tf === 'h1' ? `${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })} ${String(d.getUTCHours()).padStart(2, '0')}h` : `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
        g.fillStyle = C.mute; g.fillText(lbl, x(i) - 14, H - 6);
      }
      g.save(); g.beginPath(); g.rect(0, 0, plotW, plotH); g.clip();
      // "now" divider
      if (base) { const fx = x(r.freeze) + step / 2; if (fx < plotW && self.reveal === 0) { g.fillStyle = rgba(C.blue, 0.05); g.fillRect(fx, 0, plotW - fx, plotH); } g.setLineDash([4, 5]); g.strokeStyle = C.hair2; g.beginPath(); g.moveTo(fx, 0); g.lineTo(fx, plotH); g.stroke(); g.setLineDash([]); }
      const label = (txt, xx, yy, col, opt = {}) => {
        g.font = `700 ${opt.size || 11}px ${C.font}`; const w = g.measureText(txt).width + 12; const hh = (opt.size || 11) + 8;
        let lx = opt.align === 'right' ? xx - w : opt.align === 'center' ? xx - w / 2 : xx;
        lx = Math.max(2, Math.min(plotW - w - 2, lx));
        g.fillStyle = col; rr(lx, yy - hh / 2, w, hh, hh / 2); g.fill();
        g.fillStyle = opt.ink || (opt.dark ? '#14213d' : '#fff'); g.textBaseline = 'middle'; g.fillText(txt, lx + 6, yy + 0.5); g.textBaseline = 'alphabetic';
      };
      const col = (n) => ({ spike: C.spike, crush: C.crush, gold: C.gold, link: C.link, blue: C.blue, mute: C.mute }[n] || C.gold);
      const right = plotW;
      // lesson markup under candles
      for (const a of anns) drawAnn(a, 'under');
      // the textbook idea
      if (self.showIdea && base) tradeBox(r.book.entry, r.book.stop, r.book.target, 0.5, true);
      // user trade
      if (self.trade && base) tradeBox(self.trade.entry, self.trade.sl, self.trade.tp, 1, false);
      if (self.pitch && base) tradeBox(self.pitch.entry, self.pitch.stop, self.pitch.target, 1, false);
      if (self.spot && self.spot.show && base) { const tg = self.spot.target; const tol = r.atr * 0.3; const x0 = tg.i1 == null ? 0 : x(tg.i1) - step * 1.5; const x1 = tg.i1 == null ? right : x(tg.i2) + step * 1.5; g.fillStyle = rgba(C.spike, 0.2); g.fillRect(x0, y(tg.hi + tol), x1 - x0, y(tg.lo - tol) - y(tg.hi + tol)); g.strokeStyle = C.spike; g.lineWidth = 2; g.strokeRect(x0, y(tg.hi + tol), x1 - x0, y(tg.lo - tol) - y(tg.hi + tol)); g.lineWidth = 1; }
      // candles
      const bw = Math.max(1, step * 0.66);
      for (let i = firstIdx; i <= lastIdx; i++) {
        const [, o, h, l, c] = bars[i]; const up = c >= o; const cc = up ? C.spike : C.crush;
        g.strokeStyle = cc; g.lineWidth = 1; g.beginPath(); g.moveTo(Math.round(x(i)) + 0.5, y(h)); g.lineTo(Math.round(x(i)) + 0.5, y(l)); g.stroke();
        g.fillStyle = cc; g.fillRect(x(i) - bw / 2, y(Math.max(o, c)), bw, Math.max(1, Math.abs(y(o) - y(c))));
      }
      for (const a of anns) drawAnn(a, 'over');
      if (self.trade && base) tradeLabels(self.trade);
      if (self.pitch && base) tradeLabels({ entry: self.pitch.entry, sl: self.pitch.stop, tp: self.pitch.target });
      if (self.spot && self.spot.mark && base) { const mk = self.spot.mark; const cc = mk.ok ? C.spike : C.crush; g.strokeStyle = cc; g.lineWidth = 3; g.beginPath(); g.moveTo(x(mk.i) - 9, y(mk.p) - 9); g.lineTo(x(mk.i) + 9, y(mk.p) + 9); g.moveTo(x(mk.i) + 9, y(mk.p) - 9); g.lineTo(x(mk.i) - 9, y(mk.p) + 9); g.stroke(); g.lineWidth = 1; label('Your tap', x(mk.i), y(mk.p) - 22, cc, { align: 'center' }); }
      if (self.exit && base) { const ex = self.exit; g.strokeStyle = ex.how === 'target' ? C.spike : ex.how === 'stop' ? C.crush : C.on; g.lineWidth = 3; g.beginPath(); g.arc(x(r.freeze + ex.at), y(ex.price), 9, 0, Math.PI * 2); g.stroke(); g.lineWidth = 1; }
      g.restore();
      // last price tag
      const lp = bars[lastIdx][4]; const ly = y(lp);
      g.setLineDash([2, 3]); g.strokeStyle = C.mute; g.beginPath(); g.moveTo(0, ly); g.lineTo(plotW, ly); g.stroke(); g.setLineDash([]);
      g.fillStyle = C.blue; rr(plotW + 2, ly - 9, AX - 4, 18, 4); g.fill(); g.fillStyle = '#fff'; g.font = `600 11px ${C.mono}`; g.textBaseline = 'middle'; g.fillText(fmtP(lp, dec), plotW + 6, ly + 0.5); g.textBaseline = 'alphabetic';

      function rr(xx, yy, w, h, rad) { g.beginPath(); g.moveTo(xx + rad, yy); g.arcTo(xx + w, yy, xx + w, yy + h, rad); g.arcTo(xx + w, yy + h, xx, yy + h, rad); g.arcTo(xx, yy + h, xx, yy, rad); g.arcTo(xx, yy, xx + w, yy, rad); g.closePath(); }
      function tradeBox(entry, sl, tp, alpha, ghost) {
        const x0 = x(r.freeze) + step / 2; const x1 = right;
        g.globalAlpha = alpha;
        g.fillStyle = rgba(C.crush, ghost ? 0.1 : 0.16); g.fillRect(x0, Math.min(y(entry), y(sl)), x1 - x0, Math.abs(y(sl) - y(entry)));
        g.fillStyle = rgba(C.spike, ghost ? 0.1 : 0.16); g.fillRect(x0, Math.min(y(entry), y(tp)), x1 - x0, Math.abs(y(tp) - y(entry)));
        if (ghost) { g.setLineDash([5, 4]); for (const [p, cc] of [[sl, C.crush], [tp, C.spike]]) { g.strokeStyle = cc; g.beginPath(); g.moveTo(x0, y(p)); g.lineTo(x1, y(p)); g.stroke(); } g.setLineDash([]); label('Textbook', x0 + 4, y(tp) + (tp > entry ? 12 : -12), C.mute); }
        g.globalAlpha = 1;
      }
      function tradeLabels(t) {
        const x0 = x(r.freeze) + step / 2;
        for (const [p, cc, nm] of [[t.entry, C.on, 'Entry'], [t.sl, C.crush, 'SL'], [t.tp, C.spike, 'TP']]) {
          g.strokeStyle = cc; g.lineWidth = nm === 'Entry' ? 1 : 2; g.beginPath(); g.moveTo(x0, y(p)); g.lineTo(right, y(p)); g.stroke(); g.lineWidth = 1;
          if (nm !== 'Entry') {
            const dr = self.editable && (!self.slOnly || nm === 'SL'); label(`${dr ? '↕ ' : ''}${nm} ${fmtP(p, dec)}`, right - 6, y(p), cc, { align: 'right', size: dr ? 12 : 11 });
          }
        }
      }
      function visibleAnns() {
        const out = [];
        (r.pre || []).forEach((a) => out.push({ ...a, _p: 1 }));
        (r.steps || []).forEach((st, k) => { if (k < self.steps) st.ann.forEach((a) => out.push({ ...a, _p: k === self.steps - 1 ? self.stepP : 1 })); });
        return out.filter((a) => a.t !== 'idea');
      }
      function drawAnn(a, layer) {
        const p = a._p; const ease = 1 - Math.pow(1 - p, 3);
        if (layer === 'under') {
          if (a.t === 'zone') { const cc = a.z === 'demand' ? C.spike : C.crush; const x0 = x(a.i) - step / 2; const x1 = x0 + (right - x0) * ease; g.fillStyle = rgba(cc, 0.18); g.fillRect(x0, y(a.hi), x1 - x0, y(a.lo) - y(a.hi)); g.strokeStyle = rgba(cc, 0.8); g.strokeRect(x0, y(a.hi), x1 - x0, y(a.lo) - y(a.hi)); }
          if (a.t === 'fib') { const span = a.hi - a.lo; const x0 = x(a.i); const x1 = x0 + (right - x0) * ease; const P = (f) => (a.up ? a.hi - span * f : a.lo + span * f); g.fillStyle = rgba(C.gold, 0.14); g.fillRect(x0, Math.min(y(P(0.618)), y(P(0.79))), x1 - x0, Math.abs(y(P(0.79)) - y(P(0.618)))); g.strokeStyle = rgba(C.gold, 0.7); g.setLineDash([3, 4]); for (const f of (a.full ? [0, 0.5, 0.618, 0.79, 1] : [0, 0.5, 1])) { g.beginPath(); g.moveTo(x0, y(P(f))); g.lineTo(x1, y(P(f))); g.stroke(); } g.setLineDash([]); }
          if (a.t === 'boxN') { const bs = self.bars().slice(a.i, a.i + a.n); if (bs.length < a.n) return; const top = Math.max(...bs.map((q) => q[2])); const bot = Math.min(...bs.map((q) => q[3])); g.globalAlpha = ease; g.strokeStyle = C.gold; g.lineWidth = 2; rr(x(a.i) - step * 0.8, y(top) - 6, step * (a.n + 0.6), y(bot) - y(top) + 12, 6); g.stroke(); g.lineWidth = 1; g.globalAlpha = 1; }
          if (a.t === 'box') { const x0 = x(a.i1) - step / 2; const x1 = x0 + (x(a.i2) + step / 2 - x0) * ease; g.fillStyle = rgba(C.link, 0.12); g.fillRect(x0, y(a.hi), x1 - x0, y(a.lo) - y(a.hi)); g.strokeStyle = rgba(C.link, 0.8); g.lineWidth = 1.5; g.strokeRect(x0, y(a.hi), x1 - x0, y(a.lo) - y(a.hi)); g.lineWidth = 1; }
          if (a.t === 'line') { const cc = col(a.col); const n = Math.max(2, Math.round(a.v.length * ease)); g.strokeStyle = cc; g.lineWidth = 2; if (a.dash) g.setLineDash([5, 4]); g.beginPath(); let st = false; for (let j = 0; j < n; j++) { const v = a.v[j]; if (v == null) continue; const xx = x(a.i + j); if (!st) { g.moveTo(xx, y(v)); st = true; } else g.lineTo(xx, y(v)); } g.stroke(); g.setLineDash([]); g.lineWidth = 1; }
          return;
        }
        if (a.t === 'line' && a.label && p > 0.8) { const v = a.v[a.v.length - 1]; if (v != null) label(a.label, x(a.i + a.v.length - 1) - 4, y(v) - 12, col(a.col), { align: 'right', dark: a.col === 'gold' }); }
        if (a.t === 'box' && p > 0.5) label(a.label, x(a.i1), y(a.hi) - 12, C.link);
        if (a.t === 'vline') { g.setLineDash([5, 5]); g.strokeStyle = C.gold; g.lineWidth = 1.5; g.beginPath(); g.moveTo(x(a.i) - step / 2, 0); g.lineTo(x(a.i) - step / 2, plotH); g.stroke(); g.setLineDash([]); g.lineWidth = 1; label(a.label, x(a.i), 16, C.gold, { dark: true }); }
        if (a.t === 'fib' && a.full && p > 0.5) { const span = a.hi - a.lo; const P = (f) => (a.up ? a.hi - span * f : a.lo + span * f); for (const f of [0, 0.5, 0.618, 0.79, 1]) label(String(f), right - 4, y(P(f)), f >= 0.618 && f <= 0.79 ? C.gold : C.mute, { align: 'right', dark: f >= 0.618 && f <= 0.79 }); }
        if (a.t === 'zone' && p > 0.4) label(a.name || (a.z === 'demand' ? 'Demand' : 'Supply'), x(a.i), y(a.hi) - 12, a.z === 'demand' ? C.spike : C.crush);
        if (a.t === 'fib' && !a.full && p > 0.4) { const span = a.hi - a.lo; const P = (f) => (a.up ? a.hi - span * f : a.lo + span * f); label('Discount', x(a.i) + 4, y(P(0.79)) + (a.up ? 14 : -14), C.gold, { dark: true }); label(a.up ? 'OTE 0.618-0.79' : 'OTE 0.618-0.79', x(a.i) + 4, y(P(0.618)) + (a.up ? -12 : 12), C.gold, { dark: true }); label('0.5', right - 4, y(P(0.5)), C.mute, { align: 'right' }); }
        if (a.t === 'leg' || a.t === 'arrow') {
          const cc = col(a.col); const x1 = x(a.i1); const y1 = y(a.p1); const x2 = x1 + (x(a.i2) - x1) * ease; const y2 = y1 + (y(a.p2) - y1) * ease;
          g.strokeStyle = cc; g.lineWidth = 3; g.globalAlpha = 0.85; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
          const ang = Math.atan2(y2 - y1, x2 - x1); g.beginPath(); g.moveTo(x2, y2); g.lineTo(x2 - 12 * Math.cos(ang - 0.45), y2 - 12 * Math.sin(ang - 0.45)); g.moveTo(x2, y2); g.lineTo(x2 - 12 * Math.cos(ang + 0.45), y2 - 12 * Math.sin(ang + 0.45)); g.stroke(); g.globalAlpha = 1; g.lineWidth = 1;
          if (a.label && p > 0.6) label(a.label, (x1 + x2) / 2, (y1 + y2) / 2 - 16, cc, { size: 12 });
        }
        if (a.t === 'circle') { const cc = col(a.col || 'gold'); g.strokeStyle = cc; g.lineWidth = 2.5; g.beginPath(); g.arc(x(a.i), y(a.p), 11, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ease); g.stroke(); g.lineWidth = 1; if (a.label && p > 0.5) { const above = a.p >= (scale.lo + scale.hi) / 2; label(a.label, x(a.i), y(a.p) + (above ? -26 : 26), cc, { align: 'center', dark: cc === C.gold }); } }
        if (a.t === 'boxN' && p > 0.5) { const bs = self.bars().slice(a.i, a.i + a.n); if (bs.length === a.n) label(a.label, x(a.i) + (step * (a.n - 1)) / 2, y(Math.max(...bs.map((q) => q[2]))) - 20, C.gold, { align: 'center', dark: true }); }
        if (a.t === 'level') { const cc = col(a.col); const x0 = x(a.i); const x1 = x0 + (right - x0) * ease; g.strokeStyle = cc; g.lineWidth = 2; g.setLineDash([7, 5]); g.beginPath(); g.moveTo(x0, y(a.p)); g.lineTo(x1, y(a.p)); g.stroke(); g.setLineDash([]); g.lineWidth = 1; if (a.label && p > 0.5) label(a.label, x0, y(a.p) - 13, cc, { dark: cc === C.gold }); }
        if (a.t === 'liq') { const x0 = x(a.i); const x1 = x0 + (Math.min(right, x(a.i2) + step * 3) - x0) * ease; g.strokeStyle = C.on; g.lineWidth = 1.5; g.beginPath(); g.moveTo(x0, y(a.p)); g.lineTo(x1, y(a.p)); g.stroke(); g.lineWidth = 1; if (p > 0.5) label('$$ Liquidity $$', (x0 + x1) / 2, y(a.p) + 13, C.on, { align: 'center', ink: C.chart }); }
        if (a.t === 'swing') { if (p < 0.3) return; const up = a.kind === 'H'; g.globalAlpha = Math.min(1, p * 1.5); label(a.label, x(a.i), y(a.p) + (up ? -14 : 14), up ? C.crush : C.spike, { align: 'center' }); g.globalAlpha = 1; }
        if (a.t === 'break') { const x1 = x(a.i1); const x2 = x1 + (x(a.i2) - x1) * ease; g.strokeStyle = C.link; g.lineWidth = 2; g.beginPath(); g.moveTo(x1, y(a.p)); g.lineTo(x2, y(a.p)); g.stroke(); g.lineWidth = 1; if (p > 0.5) label(a.label, (x1 + x2) / 2, y(a.p) + (a.dir > 0 ? -13 : 13), C.link, { align: 'center' }); }
        if (a.t === 'trendline') { const sl = (a.p2 - a.p1) / (a.i2 - a.i1); const ie = a.i1 + (lastIdx + padR - a.i1) * ease; g.strokeStyle = C.link; g.lineWidth = 2.5; g.beginPath(); g.moveTo(x(a.i1), y(a.p1)); g.lineTo(x(ie), y(a.p1 + sl * (ie - a.i1))); g.stroke(); g.lineWidth = 1; for (const [ii, pp] of [[a.i1, a.p1], [a.i2, a.p2]]) { g.fillStyle = C.link; g.beginPath(); g.arc(x(ii), y(pp), 4, 0, Math.PI * 2); g.fill(); } }
      }
    };
    self.animateStep = (k, ms, done) => {
      self.steps = k + 1; self.stepP = 0;
      if (reduced) { self.stepP = 1; self.draw(); if (done) done(); return; }
      const t0 = performance.now();
      const f = (now) => { self.stepP = Math.min(1, (now - t0) / ms); self.draw(); if (self.stepP < 1) requestAnimationFrame(f); else if (done) done(); };
      requestAnimationFrame(f);
    };
    new ResizeObserver(() => self.draw()).observe(box);
    return self;
  })();

  // =====================================================================
  // Levels, leaderboard and the game loop
  // =====================================================================
  const TIERS = [['Beginner', [1, 2, 3, 4, 5, 101]], ['Intermediate', [6, 7, 8, 102]], ['Advanced', [9, 10, 11, 103]], ['Trading styles', [12, 13, 14, 15, 16, 17, 104]], ['Pro and quant', [18, 19, 20, 21, 22, 23, 24, 105]]];
  const ORDER = TIERS.flatMap(([, ids]) => ids);
  const LV = {
    1: { title: 'Candles', sub: 'Read who won each candle', schem: 'candle',
      learn: [['A candle is one slice of time', 'On a 1-hour chart each candle is one hour. Green means price closed higher than it opened; red means lower.'], ['Wicks show rejected prices', 'The thin lines are wicks: prices that were reached and then pushed back. A long lower wick at a low says buyers fought back.'], ['Engulfing = a takeover', 'When a candle\'s body swallows the whole body before it, the other side just took control.']],
      pro: 'Single-candle signals are weak on their own. Context does the work: a rejection at a 20-bar extreme after a 3 ATR move is the filter used here. Treat a candle as a trigger inside a location (support, a zone, a trend pullback), never as the whole idea.' },
    2: { title: 'Trend', sub: 'Higher highs, higher lows', schem: 'trend',
      learn: [['Uptrend', 'Higher highs (HH) and higher lows (HL): buyers keep paying more.'], ['Downtrend', 'Lower highs (LH) and lower lows (LL): sellers keep accepting less.'], ['Buy dips, sell rallies', 'Join the lows for a trendline and wait for price to pull back to it. You trade with the trend, not against it.']],
      pro: 'Swings here are fractals with 3 candles each side, so a swing is only confirmed 3 candles later: real-time structure always lags. Trendline entries have a high hit rate on touches but a poor payoff when the line breaks, because the break is often fast.' },
    3: { title: 'Support & resistance', sub: 'Prices the market remembers', schem: 'sr',
      learn: [['Floors and ceilings', 'Support is a price where buyers keep showing up; resistance is where sellers do.'], ['More touches, more attention', 'The more times a level held, the more traders watch it. Too many touches can also mean it is about to break.'], ['Flips', 'A broken resistance often becomes support on the retest, and the other way round.']],
      pro: 'Levels are zones, not lines: use a tolerance (here 0.4 ATR). Order flow clusters at round numbers and prior extremes, which is why levels work at all. Expect wicks through the level; a stop exactly at the level is where everyone else\'s stop sits.' },
    4: { title: 'Trendlines & breaks', sub: 'When a trend line gives way', schem: 'tl',
      learn: [['The line is the trend', 'A falling trendline joins lower highs. As long as price stays under it, sellers are in charge.'], ['The break', 'A clear close through the line says that side lost control.'], ['The retest', 'Price often comes back to touch the line from the other side. That is the entry, with the stop back across the line.']],
      pro: 'Trendlines are subjective: two analysts draw different ones. Anchor on confirmed swing points and require a close, not a wick, beyond the line plus a buffer (0.2 ATR here). Break-and-retest entries cut false breaks but miss the trades that never come back.' },
    5: { title: 'Chart patterns', sub: 'Double tops and bottoms', schem: 'double',
      learn: [['Double bottom (W)', 'Two lows at about the same price: sellers failed twice to push lower.'], ['Neckline', 'The high between the two lows. The pattern only counts once price closes above it.'], ['Measured move', 'The usual target is the pattern\'s height added on from the neckline.']],
      pro: 'Head and shoulders is the same logic with three peaks. Pattern statistics in books suffer from survivorship bias: patterns are named after they work. This detector requires a prior trend into the pattern and a neckline close; the stop sits halfway back into the pattern so the measured move is 2R.' },
    6: { title: 'Market structure', sub: 'BOS and change of character', schem: 'choch',
      learn: [['Break of structure (BOS)', 'Price breaks a swing in the trend\'s direction: the trend continues.'], ['Change of character (CHoCH)', 'The first break against the trend: the trend may be turning.'], ['Do not chase', 'After a CHoCH, wait for the pullback and keep the stop beyond where the new move started.']],
      pro: 'A CHoCH is information, not a reversal. Most fail and become ranges. Requiring a 45 to 85% retracement before entry improves location but filters out the strongest moves, which never pull back.' },
    7: { title: 'Supply & demand', sub: 'Where big orders sit', schem: 'sd',
      learn: [['Impulse', 'A fast run of strong candles in one direction shows one side was overwhelmed.'], ['The base is the zone', 'The quiet candle right before the impulse is a demand zone (below price) or supply zone (above price).'], ['Fresh zones', 'The first return into a zone is the one traders watch. Every revisit uses up the orders sitting there.']],
      pro: 'The idea: large orders are worked in pieces, and unfilled pieces remain at the origin of an imbalance. Zones are drawn from the base candle\'s full range here; tighter versions (body only) improve R but get skipped more often.' },
    8: { title: 'Fair value gaps', sub: 'Imbalances price comes back to', schem: 'fvg',
      learn: [['Three-candle gap', 'If candle 1\'s high and candle 3\'s low do not overlap, the space between is a fair value gap (FVG).'], ['Why it matters', 'Price moved through that area with orders on one side only. It often comes back to trade there.'], ['Trade it with the trend', 'In an uptrend, buy the first return into a gap below price; stop beyond the first candle.']],
      pro: 'Minimum gap size here is 0.35 ATR, which removes noise gaps. Gaps are common on lower timeframes, so the filter that matters is trend agreement and location. Partial fills are normal; a close beyond the far side cancels the gap.' },
    9: { title: 'Smart money concepts', sub: 'Liquidity, MSS, order blocks', schem: 'smc',
      learn: [['Liquidity', 'Stop losses cluster just past obvious highs and lows. That pool of orders is liquidity.'], ['Sweep, then shift', 'Price runs those stops, snaps back, then breaks the last swing the other way: a market structure shift (MSS).'], ['Order block (OB) in discount', 'Enter on the return to the last opposite candle before the push, in the cheap half of the move.']],
      pro: 'SMC repackages classic ideas (stop runs, failed breakouts, supply and demand) with new names. The full sequence is rare and, on this data, did worse than random at 2R. The value is in reading why price moved, not in a reliable edge.' },
    10: { title: 'Fibonacci & OTE', sub: 'How deep pullbacks go', schem: 'fib',
      learn: [['Measure the leg', 'Drag the Fibonacci tool from the start to the end of a strong move.'], ['The levels', '0.5 is half the move. 0.618 to 0.79 is the deep pullback zone, called the optimal trade entry (OTE) or golden zone.'], ['Stop and target', 'Stop beyond the start of the leg. A common target is the -0.27 extension, a bit past the leg\'s end.']],
      pro: 'There is no physical reason for 0.618; it works mostly as a shared reference point. Deep entries give large R (often 3R or more) but a lower hit rate. Judge the level by expectancy over many trades, not by memorable wins.' },
    11: { title: 'Full trade plan', sub: 'Top-down, entry, stop, size', schem: 'trend',
      learn: [['Top-down', 'Start on the higher timeframe (4h) to choose a direction. Only take trades that agree with it.'], ['Entry on the lower timeframe', 'Drop to the 1-hour to find a precise setup: trendline, level, zone or pullback.'], ['Write the plan first', 'Entry, stop beyond structure, target at 2R or better, and a size where the stop costs 1% of your account.']],
      pro: 'Multi-timeframe agreement is a filter, not a guarantee: it reduces trade count more than it improves the hit rate on this data. The plan matters because it removes decisions under pressure. Pre-commit to the stop and size before you enter.' },
    12: { title: 'Breakout trading', sub: 'Trade the escape from a range', schem: 'range',
      learn: [['Range', 'Price stuck sideways inside a box: buyers and sellers agree on price for now.'], ['Breakout', 'A strong candle closes outside the box. The side that wins often moves fast.'], ['Expect failures', 'Many breakouts snap back. The stop goes back at the middle of the range.']],
      pro: 'Breakout systems have low hit rates and fat right tails: a few large winners pay for many small losses. Volatility contraction before the break (narrow range relative to ATR) is the common filter. Slippage at the break is a real cost in live markets.' },
    13: { title: 'Mean reversion', sub: 'Stretched prices snap back', schem: 'bands',
      learn: [['Average', 'The 20-period moving average (MA) is the average close of the last 20 candles.'], ['Stretch', 'Bollinger Bands sit 2 standard deviations away. Price rarely stays outside them.'], ['Only in ranges', 'In a choppy market, buy the stretch below the lower band and target the average. In a strong trend this loses money.']],
      pro: 'Mean reversion has a high hit rate and small average win, so the risk is a few large losses when a range turns into a trend. The regime filter here is the efficiency ratio below 0.25 over 30 candles. Targets at the mean typically give 1R to 1.5R.' },
    14: { title: 'Momentum', sub: 'Moving averages and pullbacks', schem: 'ema',
      learn: [['Two averages', 'Exponential moving averages (EMA) weight recent candles more. Use a fast one (20) and a slow one (50).'], ['Direction', 'Fast above slow and both rising: momentum is up. Only buy.'], ['Entry', 'Wait for price to dip back to the fast average and bounce.']],
      pro: 'Time-series momentum is one of the better documented effects across markets, but mostly at longer horizons. Intraday EMA systems mostly harvest it with heavy noise. Average-crossover signals lag by design; entries on the first pullback reduce that lag.' },
    15: { title: 'Day trading', sub: 'Opening range breakout', schem: 'range',
      learn: [['Session open', 'When London or New York opens, a big wave of orders hits the market.'], ['Opening range', 'Mark the high and low of the first hour after the open.'], ['Opening range breakout (ORB)', 'Trade the first close outside it, stop at the middle, target 2R, out before the session ends.']],
      pro: 'Session opens concentrate volume and volatility, which is why ORB is popular. Times here use summer clocks (13:30 UTC New York, 07:00 UTC London). In production you would filter by the day\'s range relative to the open range and avoid news releases.' },
    16: { title: 'Scalping', sub: 'Small, fast trades on 5-minute charts', schem: 'ema',
      learn: [['Many small trades', 'Scalpers hold for minutes and aim for small moves.'], ['Simple rule', 'EMA 9 above EMA 21: only buy dips to the 9. Below: only sell rallies.'], ['Costs matter most', 'With small targets, the spread and fees eat a big share of every win.']],
      pro: 'Scalping edges live mostly in execution: spread, latency and fill quality. A 1.5R target that is 3 spreads away loses about 20% of its reward to costs. Retail scalping on candles alone has the weakest evidence of any style here.' },
    17: { title: 'Swing trading', sub: 'Hold for days with the daily trend', schem: 'ema',
      learn: [['Bigger picture', 'Swing traders hold for days. Start on the daily chart to pick a side.'], ['Entry on the 4-hour', 'Buy the pullback to the 4-hour EMA 50 in a daily uptrend.'], ['Wider stop, bigger target', 'Stops are wider and targets are 3R. Fewer trades, more patience, overnight risk.']],
      pro: 'Swing trading carries gap and overnight risk and financing costs on CFDs. Fewer trades means slower feedback: you need many months to know if a swing system works. This rule had a positive expectancy on the game\'s data, but on only about 35 trades, which is not enough to trust.' },
    18: { title: 'Volatility & sizing', sub: 'ATR stops and position size', schem: 'ema',
      learn: [['ATR', 'Average True Range is the average candle size over 14 candles: the market\'s normal noise.'], ['Volatility stop', 'A stop 2 ATR away gives room for noise. Wild markets get wide stops, calm ones tight.'], ['Size from the stop', 'Risk a fixed 1%: size = (1% of account) / (loss per lot at the stop).']],
      pro: 'Fixed-fractional sizing keeps risk constant in money terms while the stop adapts to volatility. Kelly sizing maximises growth but needs an accurate win rate and payoff, which you never have; most professionals use a fraction of Kelly or a fixed 0.25 to 1%. The plan check in this level is the 1.5 to 3 ATR stop band.' },
    19: { title: 'Regime & expectancy', sub: 'Pick the strategy for the market', schem: 'bands',
      learn: [['Regime', 'Markets alternate between trending and ranging. Each needs a different strategy.'], ['Efficiency ratio', 'Net move divided by total distance travelled: near 0 is chop, near 1 is a clean trend.'], ['Expectancy', 'Average result per trade = win rate x average win - loss rate x average loss. It must be positive over many trades.']],
      pro: 'Regime switching sounds obvious but regimes are only clear in hindsight; filters lag. Expectancy needs a large sample: with 30 trades the error bar on a 35% win rate is about plus or minus 17 points. Every level\'s pro notes show the full backtest on the game\'s data so you can judge each rule the way a quant would.' },
    20: { title: 'Expectancy', sub: 'Does a rule make money over time?', schem: 'bars',
      learn: [['Win rate is not enough', 'A rule that wins 70% can still lose money if its losers are bigger than its winners.'], ['Expectancy', 'Average result per trade = win rate x average win - loss rate x average loss, in R.'], ['Break-even', 'With a 2R target you only need to win 1 in 3 trades to break even: 1 / (1 + R).']],
      pro: 'Expectancy is the first number any systematic trader checks, and it must survive costs. Measure it in R so it is independent of position size. Report it with the sample size: +0.2R over 30 trades and +0.2R over 3,000 trades are very different claims.' },
    21: { title: 'Drawdowns & streaks', sub: 'What a winning rule feels like', schem: 'curves',
      learn: [['Losing streaks are normal', 'Even a profitable rule loses 5, 6 or more in a row regularly.'], ['Drawdown', 'The drop from your highest balance to the lowest point after it.'], ['Size decides the pain', 'The same rule at 5% risk per trade has drawdowns several times deeper than at 1%.']],
      pro: 'Monte Carlo simulation reshuffles possible trade sequences to show the range of outcomes a rule can produce. Plan around the bad end of that range, not the average: the 90th percentile drawdown is the one you will live through.' },
    22: { title: 'Sizing & risk of ruin', sub: 'How much to risk per trade', schem: 'curves',
      learn: [['Size from the stop', 'Lots = money you risk / (stop distance x value per point per lot).'], ['Kelly', 'The Kelly formula gives the growth-maximising fraction, f = W - (1 - W) / R. It assumes you know your edge exactly.'], ['Risk of ruin', 'The bigger the risk per trade, the more likely a normal losing run halves your account.']],
      pro: 'Full Kelly on an overestimated edge is a common way to blow up. Fractional Kelly (a quarter to a half) or a fixed 0.25 to 1% of equity gives most of the growth with a fraction of the variance. Prop firms add hard daily and total loss limits on top.' },
    23: { title: 'Correlation', sub: 'When two trades are really one', schem: 'scatter',
      learn: [['Correlation', 'A number from -1 to +1 for how two markets move together. +1 means in step, 0 means unrelated.'], ['Hidden double risk', 'Two trades in highly correlated markets act like one trade at double size.'], ['It changes', 'Correlations shift over time and jump towards 1 in a crash, when you need diversification most.']],
      pro: 'Portfolio risk for two positions: sqrt(r1² + r2² + 2·ρ·r1·r2). Desks cap risk per theme (all US indices, all USD pairs) rather than per trade. Measure correlation on returns, never on prices, which are trending and give spurious results.' },
    24: { title: 'Backtest traps', sub: 'Overfitting, look-ahead, luck', schem: 'pairs',
      learn: [['Overfitting', 'Tuning a rule until it fits the past perfectly mostly fits noise. It fails on new data.'], ['Look-ahead bias', 'Using information in a backtest that you could not have had at the time.'], ['Out-of-sample', 'Fix the rules first, then test on data you never looked at. That result is the honest one.']],
      pro: 'Every test you run on the same data raises the chance one looks good by luck (data snooping). Track how many variants you tried, demand a t-stat above about 2 (and higher after many trials), include costs, and walk forward: re-fit on a rolling window and test only on the next unseen period.' },
    101: { title: 'Beginner boss', sub: 'Everything from levels 1 to 5', schem: 'trend', boss: true,
      learn: [['Mixed charts', 'Candles, trends, levels, trendlines and patterns, in any order.'], ['New round types', 'Speed reads, tap-the-chart, place the stop, take-or-skip.'], ['Three hearts', 'Every mistake costs a heart. Lose all three and you start again.']],
      pro: 'Bosses use charts you have not seen in the levels, drawn from the same rules. Pass to prove the basics stick.' },
    102: { title: 'Intermediate boss', sub: 'Structure, zones and gaps', schem: 'choch', boss: true,
      learn: [['Structure', 'Spot the change of character and wait for the pullback.'], ['Zones and gaps', 'Find fresh demand and supply zones and fair value gaps.'], ['Judge the pitch', 'Your traders pitch trades. Some have a hidden flaw.']],
      pro: 'Mixed rounds from levels 6 to 8. Watch for stops inside the zone and targets that pay less than they risk.' },
    103: { title: 'Advanced boss', sub: 'Smart money, Fibonacci, full plans', schem: 'smc', boss: true,
      learn: [['Liquidity and order blocks', 'Read the sweep, the shift and the order block.'], ['Golden zone', 'Find deep pullbacks with Fibonacci.'], ['Top-down', 'The higher timeframe decides the side.']],
      pro: 'Mixed rounds from levels 9 to 11.' },
    104: { title: 'Styles boss', sub: 'Breakouts to swing trades', schem: 'range', boss: true,
      learn: [['Know the style', 'Breakout, mean reversion, momentum, day, scalp or swing: each has its own rules.'], ['Match the target', 'Mean reversion targets the average; swing trades aim for 3R.'], ['Spot the misfit', 'A trade that is fine for one style can be wrong for another.']],
      pro: 'Mixed rounds from levels 12 to 17.' },
    105: { title: 'Quant boss', sub: 'Numbers, risk and judgement', schem: 'curves', boss: true,
      learn: [['Expectancy and sizing', 'Work out what a rule earns and how much to risk.'], ['Streaks and correlation', 'Expect losing runs and hidden double risk.'], ['Honest testing', 'Spot overfitting and luck.']],
      pro: 'The final test mixes quant questions with chart decisions, the way a risk manager thinks about a trading desk.' },
  };
  const PATH = Object.keys(LV).map(Number).map((id) => ({ id, title: LV[id].title, sub: LV[id].sub }));
  const SV = (body) => `<svg viewBox="0 0 320 120" font-family="Inter" font-weight="700" font-size="11">${body}</svg>`;
  const SCHEM = {
    candle: SV('<path d="M20 20 L70 40 L110 55 L150 80" stroke="var(--crush)" stroke-width="3" fill="none" stroke-linecap="round"/><line x1="190" y1="40" x2="190" y2="108" stroke="var(--spike)" stroke-width="2"/><rect x="182" y="40" width="16" height="22" fill="var(--spike)"/><circle cx="190" cy="104" r="11" fill="none" stroke="var(--gold)" stroke-width="2.5"/><path d="M215 60 L300 20" stroke="var(--spike)" stroke-width="3" fill="none" stroke-dasharray="6 5"/><text x="210" y="112" fill="var(--gold)">long lower wick</text>'),
    trend: SV('<path d="M10 100 L60 60 L85 80 L140 40 L165 62 L220 22 L245 44" stroke="var(--on)" stroke-width="3" fill="none" stroke-linejoin="round"/><line x1="10" y1="104" x2="300" y2="34" stroke="var(--link)" stroke-width="2.5"/><text x="52" y="52" fill="var(--crush)">HH</text><text x="132" y="32" fill="var(--crush)">HH</text><text x="212" y="14" fill="var(--crush)">HH</text><text x="78" y="96" fill="var(--spike)">HL</text><text x="158" y="78" fill="var(--spike)">HL</text><circle cx="248" cy="46" r="10" fill="none" stroke="var(--gold)" stroke-width="2.5"/>'),
    sr: SV('<line x1="10" y1="80" x2="310" y2="80" stroke="var(--gold)" stroke-width="2.5" stroke-dasharray="8 5"/><path d="M10 30 L50 78 L80 40 L120 79 L150 35 L190 78 L215 50 L245 79" stroke="var(--on)" stroke-width="3" fill="none" stroke-linejoin="round"/><g fill="none" stroke="var(--gold)" stroke-width="2"><circle cx="50" cy="80" r="8"/><circle cx="120" cy="80" r="8"/><circle cx="190" cy="80" r="8"/><circle cx="245" cy="80" r="8"/></g><path d="M250 76 L300 30" stroke="var(--spike)" stroke-width="3" stroke-dasharray="6 5"/><text x="14" y="102" fill="var(--gold)">support: price held here</text>'),
    tl: SV('<path d="M10 14 L40 50 L70 34 L100 64 L130 52 L160 80 L190 70 L215 40 L240 58 L300 18" stroke="var(--on)" stroke-width="3" fill="none" stroke-linejoin="round"/><line x1="10" y1="10" x2="300" y2="96" stroke="var(--link)" stroke-width="2.5"/><circle cx="215" cy="40" r="9" fill="none" stroke="var(--gold)" stroke-width="2.5"/><circle cx="240" cy="58" r="9" fill="none" stroke="var(--gold)" stroke-width="2.5"/><text x="196" y="22" fill="var(--gold)">break</text><text x="250" y="80" fill="var(--gold)">retest</text>'),
    double: SV('<path d="M10 14 L60 96 L110 46 L160 96 L210 40 L300 10" stroke="var(--on)" stroke-width="3" fill="none" stroke-linejoin="round"/><line x1="90" y1="46" x2="310" y2="46" stroke="var(--link)" stroke-width="2" stroke-dasharray="6 4"/><text x="40" y="114" fill="var(--gold)">bottom 1</text><text x="140" y="114" fill="var(--gold)">bottom 2</text><text x="236" y="62" fill="var(--link)">neckline</text>'),
    choch: SV('<path d="M10 20 L40 50 L60 38 L90 76 L110 62 L140 100 L170 54 L195 70 L240 30 L300 14" stroke="var(--on)" stroke-width="3" fill="none" stroke-linejoin="round"/><line x1="110" y1="62" x2="160" y2="62" stroke="var(--link)" stroke-width="2"/><text x="112" y="56" fill="var(--link)">CHoCH</text><text x="52" y="30" fill="var(--crush)">LH</text><text x="82" y="92" fill="var(--spike)">LL</text><circle cx="195" cy="70" r="9" fill="none" stroke="var(--gold)" stroke-width="2.5"/>'),
    sd: SV('<rect x="60" y="78" width="250" height="18" fill="var(--spike)" opacity=".2" stroke="var(--spike)"/><path d="M10 60 L50 84 L70 86 L90 30 L120 18 L170 40 L210 84 L240 60 L300 20" stroke="var(--on)" stroke-width="3" fill="none" stroke-linejoin="round"/><text x="230" y="112" fill="var(--spike)">demand zone</text><circle cx="210" cy="84" r="9" fill="none" stroke="var(--gold)" stroke-width="2.5"/>'),
    fvg: SV('<rect x="104" y="44" width="200" height="22" fill="var(--link)" opacity=".2"/><g stroke-width="2"><line x1="90" y1="60" x2="90" y2="100" stroke="var(--spike)"/><rect x="84" y="66" width="12" height="26" fill="var(--spike)"/><line x1="120" y1="26" x2="120" y2="92" stroke="var(--spike)"/><rect x="113" y="30" width="14" height="60" fill="var(--spike)"/><line x1="150" y1="14" x2="150" y2="46" stroke="var(--spike)"/><rect x="144" y="18" width="12" height="22" fill="var(--spike)"/></g><text x="196" y="60" fill="var(--link)">gap (FVG)</text>'),
    smc: SV('<path d="M10 40 L45 75 L70 52 L100 88 L120 70 L140 102 L170 60 L195 30 L220 74 L300 18" stroke="var(--on)" stroke-width="3" fill="none" stroke-linejoin="round"/><line x1="100" y1="90" x2="150" y2="90" stroke="var(--on)" stroke-width="1.5"/><text x="90" y="114" fill="var(--on)" font-size="10">$$ liquidity</text><circle cx="140" cy="102" r="9" fill="none" stroke="var(--crush)" stroke-width="2.5"/><line x1="120" y1="70" x2="178" y2="70" stroke="var(--link)" stroke-width="2"/><text x="150" y="64" fill="var(--link)">MSS</text><rect x="196" y="64" width="110" height="14" fill="var(--spike)" opacity=".25" stroke="var(--spike)"/><text x="222" y="94" fill="var(--spike)">order block</text>'),
    fib: SV('<rect x="10" y="62" width="300" height="20" fill="var(--gold)" opacity=".18"/><path d="M10 104 L120 14 L200 76 L300 6" stroke="var(--on)" stroke-width="3" fill="none" stroke-linejoin="round"/><g stroke="var(--mute)" stroke-dasharray="4 4"><line x1="10" y1="14" x2="310" y2="14"/><line x1="10" y1="59" x2="310" y2="59"/><line x1="10" y1="104" x2="310" y2="104"/></g><text x="250" y="76" fill="var(--gold)">0.618-0.79</text><text x="280" y="55" fill="var(--mute)">0.5</text>'),
    range: SV('<rect x="20" y="40" width="200" height="44" fill="var(--link)" opacity=".12" stroke="var(--link)"/><path d="M20 70 L45 44 L70 80 L95 46 L120 78 L145 44 L170 80 L200 50 L220 70 L260 20 L300 10" stroke="var(--on)" stroke-width="3" fill="none" stroke-linejoin="round"/><text x="24" y="104" fill="var(--link)">range</text><circle cx="245" cy="36" r="9" fill="none" stroke="var(--gold)" stroke-width="2.5"/><text x="230" y="60" fill="var(--gold)">breakout</text>'),
    bands: SV('<path d="M10 40 Q80 20 160 40 T310 40" stroke="var(--link)" stroke-width="2" fill="none" stroke-dasharray="5 4"/><path d="M10 60 Q80 40 160 60 T310 60" stroke="var(--gold)" stroke-width="2.5" fill="none"/><path d="M10 80 Q80 60 160 80 T310 80" stroke="var(--link)" stroke-width="2" fill="none" stroke-dasharray="5 4"/><path d="M10 58 L60 46 L100 70 L140 96 L180 66 L230 34 L270 64 L300 58" stroke="var(--on)" stroke-width="3" fill="none" stroke-linejoin="round"/><circle cx="140" cy="96" r="9" fill="none" stroke="var(--gold)" stroke-width="2.5"/><text x="150" y="114" fill="var(--gold)">stretched: back to the mean</text>'),
    bars: SV('<g fill="var(--link)"><rect x="30" y="20" width="36" height="84" rx="4"/><rect x="90" y="46" width="36" height="58" rx="4"/><rect x="150" y="62" width="36" height="42" rx="4" fill="var(--gold)"/><rect x="210" y="74" width="36" height="30" rx="4"/><rect x="270" y="82" width="36" height="22" rx="4"/></g><text x="150" y="56" fill="var(--gold)">2R: 33%</text>'),
    curves: SV('<path d="M10 60 L60 50 L110 66 L160 40 L210 52 L260 30 L310 24" stroke="var(--spike)" stroke-width="2.5" fill="none"/><path d="M10 60 L60 70 L110 58 L160 84 L210 76 L260 96 L310 88" stroke="var(--crush)" stroke-width="2.5" fill="none"/><path d="M10 60 L60 56 L110 62 L160 58 L210 46 L260 54 L310 44" stroke="var(--link)" stroke-width="2.5" fill="none"/><text x="14" y="112" fill="var(--mute)">same rule, different luck</text>'),
    scatter: SV('<g fill="var(--link)" opacity=".8">' + Array.from({ length: 40 }, (_, i) => { const x = 20 + ((i * 53) % 280); const y = 110 - x * 0.3 - ((i * 37) % 30); return `<circle cx="${x}" cy="${y}" r="3"/>`; }).join('') + '</g><line x1="20" y1="104" x2="300" y2="14" stroke="var(--gold)" stroke-width="2"/><text x="190" y="110" fill="var(--gold)">r = +0.8</text>'),
    pairs: SV('<g><rect x="30" y="20" width="22" height="70" fill="var(--spike)"/><rect x="56" y="70" width="22" height="20" fill="var(--crush)"/><rect x="120" y="40" width="22" height="50" fill="var(--spike)"/><rect x="146" y="84" width="22" height="6" fill="var(--crush)"/><rect x="210" y="34" width="22" height="56" fill="var(--spike)"/><rect x="236" y="76" width="22" height="14" fill="var(--crush)"/></g><line x1="10" y1="90" x2="310" y2="90" stroke="var(--mute)"/><text x="30" y="110" fill="var(--spike)">in-sample</text><text x="140" y="110" fill="var(--crush)">out-of-sample</text>'),
    ema: SV('<path d="M10 100 Q120 80 310 20" stroke="var(--link)" stroke-width="2.5" fill="none"/><path d="M10 90 Q120 60 310 8" stroke="var(--gold)" stroke-width="2.5" fill="none"/><path d="M10 92 L50 70 L80 80 L120 50 L150 64 L190 36 L220 46 L260 20 L300 10" stroke="var(--on)" stroke-width="3" fill="none" stroke-linejoin="round"/><circle cx="220" cy="46" r="9" fill="none" stroke="var(--gold)" stroke-width="2.5"/><text x="20" y="114" fill="var(--gold)">fast EMA</text><text x="90" y="114" fill="var(--link)">slow EMA</text>'),
  };

  // glossary: [title, aliases, definition]
  const GLOSS = [
    ['Candle', ['candle', 'candles', 'candlestick'], 'One bar on the chart covering a fixed time (5 minutes, 1 hour...). It shows the open, high, low and close.'],
    ['Body', ['body'], 'The thick part of a candle, from the open to the close.'],
    ['Wick', ['wick', 'wicks'], 'The thin line above or below the body: prices reached during the candle but rejected by the close.'],
    ['Pin bar', ['pin bar'], 'A candle with a very long wick on one side and a small body: a sharp rejection of a price.'],
    ['Engulfing candle', ['engulfing', 'bullish engulfing', 'bearish engulfing'], 'A candle whose body fully covers the body before it, in the opposite colour. One side just took over.'],
    ['Timeframe', ['timeframe', 'timeframes', '1-hour chart', '4-hour chart', 'daily chart'], 'How much time each candle covers. Higher timeframes show the big picture; lower ones show detail.'],
    ['Trend', ['trend', 'uptrend', 'downtrend'], 'A market moving in one direction over time: up (higher highs and lows) or down (lower highs and lows).'],
    ['Swing high / swing low', ['swing', 'swings', 'swing high', 'swing low', 'swing highs', 'swing lows'], 'A local peak or dip: a candle higher (or lower) than the 3 on each side.'],
    ['Higher high (HH)', ['higher high', 'HH'], 'A swing high above the previous swing high. Sign of an uptrend.'],
    ['Higher low (HL)', ['higher low', 'HL', 'higher lows'], 'A swing low above the previous swing low. Sign of an uptrend.'],
    ['Lower high (LH)', ['lower high', 'LH', 'lower highs'], 'A swing high below the previous swing high. Sign of a downtrend.'],
    ['Lower low (LL)', ['lower low', 'LL', 'lower lows'], 'A swing low below the previous swing low. Sign of a downtrend.'],
    ['Pullback', ['pullback', 'pullbacks', 'pulled back', 'dip'], 'A short move against the trend before it continues. Trend traders enter on pullbacks.'],
    ['Trendline', ['trendline', 'trendlines', 'trend line'], 'A straight line joining swing lows (uptrend) or swing highs (downtrend).'],
    ['Support', ['support'], 'A price area where buying has stopped falls before: a floor.'],
    ['Resistance', ['resistance'], 'A price area where selling has stopped rises before: a ceiling.'],
    ['Flip', ['flip'], 'When broken resistance becomes support, or broken support becomes resistance.'],
    ['Retest', ['retest'], 'Price coming back to a level it just broke, to test it from the other side.'],
    ['Breakout', ['breakout', 'breakouts'], 'Price closing outside a range or level it was stuck behind.'],
    ['Range', ['range', 'ranging', 'consolidation'], 'Sideways price action between a clear high and low.'],
    ['Double top / bottom', ['double bottom', 'double top'], 'Two peaks (M) or two dips (W) at about the same price: a failed attempt to go further, often a reversal.'],
    ['Neckline', ['neckline'], 'The line through the middle point of a pattern. The pattern counts once price closes beyond it.'],
    ['Measured move', ['measured move'], 'A target equal to the pattern\'s height, projected from the breakout point.'],
    ['Market structure', ['structure', 'market structure'], 'The pattern of swing highs and lows that shows who is in control.'],
    ['Break of structure (BOS)', ['BOS', 'break of structure'], 'Price breaking a swing in the same direction as the trend: continuation.'],
    ['Change of character (CHoCH)', ['CHoCH', 'change of character'], 'The first break of a swing against the trend: a warning the trend may be turning.'],
    ['Market structure shift (MSS)', ['MSS', 'market structure shift'], 'Smart-money name for a decisive break of the last swing after a liquidity sweep.'],
    ['Impulse', ['impulse', 'leg'], 'A strong, fast move in one direction.'],
    ['Supply zone', ['supply zone', 'supply'], 'A price area above the market where big sell orders were placed and may still wait.'],
    ['Demand zone', ['demand zone', 'demand'], 'A price area below the market where big buy orders were placed and may still wait.'],
    ['Fresh zone', ['fresh'], 'A zone price has not returned to yet. Each revisit uses up the orders inside.'],
    ['Order block (OB)', ['order block', 'OB'], 'The last opposite-colour candle before a strong move: where large orders are thought to have entered.'],
    ['Fair value gap (FVG)', ['fair value gap', 'FVG', 'imbalance'], 'A three-candle gap where candle 1 and candle 3 do not overlap. Price moved through it one-sided.'],
    ['Liquidity', ['liquidity'], 'Resting orders, mostly stop losses, sitting just beyond obvious highs and lows.'],
    ['Liquidity sweep', ['sweep', 'liquidity sweep'], 'A quick move past a high or low to trigger the stops there, then straight back.'],
    ['Premium / discount', ['premium', 'discount', 'premium zone', 'discount zone'], 'Upper half (premium) and lower half (discount) of a move. Buy in discount, sell in premium.'],
    ['Smart money', ['smart money', 'SMC'], 'A trading style built on how banks and funds are thought to fill large orders.'],
    ['Fibonacci retracement', ['Fibonacci'], 'A tool that marks 0.236, 0.382, 0.5, 0.618 and 0.786 of a move to find pullback levels.'],
    ['Optimal trade entry (OTE)', ['OTE', 'optimal trade entry', 'golden zone'], 'The 0.618 to 0.79 retracement band of a leg: a deep pullback entry.'],
    ['Extension', ['extension', '-0.27 extension'], 'A Fibonacci level beyond the end of the leg, used as a target.'],
    ['Top-down analysis', ['top-down', 'top-down analysis'], 'Reading the higher timeframe first for direction, then a lower one for the entry.'],
    ['Confluence', ['confluence'], 'Several independent reasons agreeing on the same trade.'],
    ['Moving average (MA)', ['moving average', 'MA', 'average'], 'The average closing price of the last N candles, drawn as a line.'],
    ['Exponential moving average (EMA)', ['EMA', 'exponential moving average', 'EMA 9', 'EMA 20', 'EMA 21', 'EMA 50'], 'A moving average that gives more weight to recent candles, so it reacts faster.'],
    ['Standard deviation', ['standard deviation', 'standard deviations'], 'A measure of how spread out prices are around their average.'],
    ['Bollinger Bands', ['Bollinger Bands'], 'Lines 2 standard deviations above and below a 20-period average.'],
    ['Mean reversion', ['mean reversion'], 'A strategy that bets stretched prices return toward their average.'],
    ['Momentum', ['momentum'], 'The tendency of a move to keep going in the same direction for a while.'],
    ['Opening range', ['opening range', 'ORB', 'opening range breakout'], 'The high and low of the first period after a market opens. A breakout of it is an ORB.'],
    ['Session', ['session'], 'The trading hours of a major market (Tokyo, London, New York). Opens bring volume.'],
    ['Scalping', ['scalping', 'scalp', 'scalpers'], 'Very short trades, minutes long, aiming for small moves.'],
    ['Day trading', ['day trading', 'day traders'], 'Trades opened and closed in the same day.'],
    ['Swing trading', ['swing trading', 'swing trades', 'swing traders'], 'Trades held for days to weeks to catch one swing of the market.'],
    ['Stop loss (SL)', ['stop loss', 'stop losses', 'SL', 'stop'], 'An order that closes your trade at a set loss if price goes against you.'],
    ['Take profit (TP)', ['take profit', 'TP', 'target'], 'An order that closes your trade at a set profit.'],
    ['R (risk unit)', ['2R', '1.5R', '3R', '1R'], 'One R is the amount you lose if the stop is hit. 2R means a target that makes twice that.'],
    ['Reward to risk (R:R)', ['R:R', 'reward to risk', 'reward-to-risk'], 'How much the target makes compared with what the stop loses. 2:1 means twice.'],
    ['Lot', ['lot', 'lots'], 'The unit of trade size. 1 lot of gold is 100 ounces; 1 lot of EUR/USD is 100,000 euros; 1 lot of an index is 1 point per dollar here.'],
    ['Position sizing', ['position sizing', 'size'], 'Choosing how many lots so the stop costs a fixed share of your account.'],
    ['Spread', ['spread'], 'The gap between the buy and sell price. It is a cost on every trade.'],
    ['Average True Range (ATR)', ['ATR', 'Average True Range'], 'The average candle range over the last 14 candles, gaps included: a measure of volatility.'],
    ['Volatility', ['volatility', 'noise'], 'How much price moves around. High volatility means bigger candles and wider stops.'],
    ['Regime', ['regime'], 'The current kind of market: trending or ranging.'],
    ['Efficiency ratio', ['efficiency ratio'], 'Net price change divided by the total distance travelled. Near 0 = chop, near 1 = clean trend.'],
    ['Expectancy', ['expectancy'], 'The average result per trade over many trades, in R. Positive means the rule makes money over time.'],
    ['Win rate', ['win rate', 'hit rate'], 'The share of trades that reach the target.'],
    ['Backtest', ['backtest'], 'Testing a rule on past data to see how it would have done.'],
  ];
  const GL = {}; GLOSS.forEach(([t, al, d], i) => { for (const a of al) GL[a.toLowerCase()] = i; });
  const ALIASES = Object.keys(GL).sort((a, b) => b.length - a.length);
  const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const TERM_RE = new RegExp(`(^|[^A-Za-z0-9-])(${ALIASES.map(reEsc).join('|')})(?![A-Za-z0-9])`, 'gi');
  const CASED = new Set(['HH', 'HL', 'LH', 'LL', 'OB', 'FVG', 'MSS', 'BOS', 'CHoCH', 'OTE', 'MA', 'EMA', 'SL', 'TP', 'ATR', 'ORB', 'SMC', 'R']);
  function linkify(text) {
    const used = new Set();
    return esc(text).replace(TERM_RE, (m, pre, w) => {
      const key = w.toLowerCase(); const id = GL[key];
      if (id == null) return m;
      const exact = ALIASES.find((a) => a.toLowerCase() === key);
      if (CASED.has(exact) && w !== exact) return m;
      if (exact.length <= 2 && !/^[A-Z0-9.]+$/.test(w)) return m;
      if (used.has(id)) return m;
      used.add(id);
      return `${pre}<button type="button" class="term" data-g="${id}">${w}</button>`;
    });
  }

  // ---- small SVG charts for quant rounds ----
  function candleSvg(bars) {
    const W = 600; const H = 300; const lo = Math.min(...bars.map((b) => b[3])); const hi = Math.max(...bars.map((b) => b[2])); const y = (p) => 10 + (1 - (p - lo) / (hi - lo || 1)) * (H - 20); const step = W / bars.length;
    return `<svg viewBox="0 0 ${W} ${H}" class="vsvg" role="img" aria-label="Price chart">${bars.map((b, i) => { const up = b[4] >= b[1]; const c = up ? 'var(--spike)' : 'var(--crush)'; const x = i * step + step / 2; return `<line x1="${x}" x2="${x}" y1="${y(b[2])}" y2="${y(b[3])}" stroke="${c}"/><rect x="${x - step * 0.32}" width="${step * 0.64}" y="${y(Math.max(b[1], b[4]))}" height="${Math.max(1, Math.abs(y(b[1]) - y(b[4])))}" fill="${c}"/>`; }).join('')}</svg>`;
  }
  function vizSvg(v, reveal) {
    const W = 600; const H = 300; const pad = 40;
    if (v.t === 'bars') { const mx = Math.max(0.0001, ...v.items.map((x) => x[1] || 0)); const bw = (W - pad * 2) / v.items.length; return `<svg viewBox="0 0 ${W} ${H}" class="vsvg">${v.items.map(([l, val], i) => { const h = val == null ? 6 : (val / mx) * (H - 80); const x = pad + i * bw + bw * 0.15; return `<rect x="${x}" y="${H - 40 - h}" width="${bw * 0.7}" height="${h}" rx="6" fill="var(--link)"/><text x="${x + bw * 0.35}" y="${H - 18}" text-anchor="middle" class="vl">${esc(l)}</text><text x="${x + bw * 0.35}" y="${H - 48 - h}" text-anchor="middle" class="vl b">${val == null ? '?' : `${Math.round(val * 100)}%`}</text>`; }).join('')}</svg>`; }
    if (v.t === 'curves') { const all2 = v.curves.flat(); const lo = Math.min(...all2, 0.5); const hi = Math.max(...all2, 1.5); const y = (p) => 10 + (1 - (p - lo) / (hi - lo)) * (H - 30); const n = v.curves[0].length; const x = (i) => pad + (i / (n - 1)) * (W - pad - 10); return `<svg viewBox="0 0 ${W} ${H}" class="vsvg"><line x1="${pad}" x2="${W - 10}" y1="${y(1)}" y2="${y(1)}" stroke="var(--mute)" stroke-dasharray="4 4"/><text x="4" y="${y(1) + 4}" class="vl">start</text>${v.curves.map((c) => `<polyline fill="none" stroke="${c[c.length - 1] >= 1 ? 'var(--spike)' : 'var(--crush)'}" stroke-opacity=".7" stroke-width="1.6" points="${c.map((p, i) => `${x(i).toFixed(1)},${y(p).toFixed(1)}`).join(' ')}"/>`).join('')}</svg>`; }
    if (v.t === 'scatter') { const xs = v.pts.map((p) => p[0]); const ys = v.pts.map((p) => p[1]); const m = Math.max(...xs.map(Math.abs), ...ys.map(Math.abs)); const sx = (a) => W / 2 + (a / m) * (W / 2 - 30); const sy = (a) => H / 2 - (a / m) * (H / 2 - 20); return `<svg viewBox="0 0 ${W} ${H}" class="vsvg"><line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" stroke="var(--hair2)"/><line y1="0" y2="${H}" x1="${W / 2}" x2="${W / 2}" stroke="var(--hair2)"/>${v.pts.map((p) => `<circle cx="${sx(p[0]).toFixed(1)}" cy="${sy(p[1]).toFixed(1)}" r="3" fill="var(--link)" fill-opacity=".7"/>`).join('')}${reveal ? `<text x="12" y="24" class="vl b">correlation ${v.r > 0 ? '+' : ''}${v.r}</text>` : ''}</svg>`; }
    if (v.t === 'pairs') { const vals = v.items.flatMap((x) => [x[1], x[2]]); const m = Math.max(...vals.map(Math.abs), 0.1); const bw = (W - pad * 2) / v.items.length; const y0 = H / 2; const sc = (H / 2 - 40) / m; return `<svg viewBox="0 0 ${W} ${H}" class="vsvg"><line x1="${pad}" x2="${W - 10}" y1="${y0}" y2="${y0}" stroke="var(--mute)"/>${v.items.map(([l, a, b], i) => { const x = pad + i * bw; const hA = a * sc; const hB = b * sc; return `<rect x="${x + 4}" y="${hA > 0 ? y0 - hA : y0}" width="${bw / 2 - 6}" height="${Math.abs(hA)}" fill="var(--spike)"/>${reveal ? `<rect x="${x + bw / 2}" y="${hB > 0 ? y0 - hB : y0}" width="${bw / 2 - 6}" height="${Math.abs(hB)}" fill="var(--crush)"/>` : ''}<text x="${x + bw / 2}" y="${H - 8}" text-anchor="middle" class="vl">${esc(l)}</text>`; }).join('')}<text x="${pad}" y="18" class="vl" fill="var(--spike)">first half</text>${reveal ? `<text x="${pad + 90}" y="18" class="vl">second half (red)</text>` : ''}</svg>`; }
    return '';
  }

  // =====================================================================
  // Server calls: every answer is graded on the server
  // =====================================================================
  async function call(path, body) {
    const opts = body ? { method: 'POST', body } : {};
    try { return await TW.api(path, opts); } catch (e) {
      if (e.httpStatus === 401 && TW.refreshTokenIfNeeded) { await TW.refreshTokenIfNeeded().catch(() => {}); return TW.api(path, opts); }
      throw e;
    }
  }
  function fail(e) { TW.toast(e.message || 'Something went wrong. Try again.', 'danger'); if (e.httpStatus === 401) TW.requireAuth(); }

  // ---------- progression ----------
  const RANKS = [[0, 'Intern'], [1500, 'Junior trader'], [5000, 'Trader'], [11000, 'Senior trader'], [20000, 'Portfolio manager'], [32000, 'Head of desk'], [48000, 'Quant']];
  const rankOf = (s) => RANKS.filter(([n]) => (Number(s) || 0) >= n).pop()[1];
  const nextRank = (s) => RANKS.find(([n]) => n > s);
  const KIND_NAME = { call: 'Call it', spot: 'Spot it', stop: 'Place the stop', skip: 'Take or skip', speed: 'Speed read', calc: 'Quant question', sim: 'Simulation' };
  const NEED = 2;
  const HOME = { levels: [], balance: 10000, totalScore: 0, streak: 0, board: { top: [] } };
  function needText(lk) {
    if (!lk) return '';
    if (lk.boss) return `Get <b>${NEED} stars</b> on every level in this tier (${lk.have} of ${lk.of} done)`;
    return `Get <b>${NEED} stars</b> (60% of the score) on ${LV[lk.prev] && LV[lk.prev].boss ? 'the ' : ''}${esc(LV[lk.prev] ? LV[lk.prev].title : 'the level before')}`;
  }

  function screen(id) { ['scrHome', 'scrIntro', 'scrPlay'].forEach((s) => { $(s).hidden = s !== id; }); document.body.classList.toggle('cs-playing', id === 'scrPlay'); window.scrollTo(0, 0); }
  async function home() {
    screen('scrHome'); Snd.mode('calm'); $('viz').hidden = true;
    try { Object.assign(HOME, await call('/api/school')); } catch (e) { $('ccLvl').innerHTML = `<p class="fine">${esc(e.message || 'Chart School could not load.')} <a href="/learn">Try again</a></p>`; return; }
    $('hBal').textContent = money(HOME.balance);
    $('hRank').textContent = HOME.board.me ? `#${HOME.board.me.rank}` : '-';
    HOME.byId = new Map(HOME.levels.map((l) => [l.id, l]));
    HOME.sel = nextLevel();
    paintRank(); paintStreak(); paintTrack(); paintLevel(HOME.sel); paintBoard();
  }

  // ---------- home: command center ----------
  // Coins for a level's stars and boss win (same amounts as server/school/service.js).
  const STAR_COINS = { 1: 5, 2: 10, 3: 20 }; const BOSS_COINS = 50;
  const TIER_COL = ['var(--spike)', 'var(--blue)', '#a26bfa', '#ff8a3d', 'var(--gold)'];
  const ICO = {
    lock: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
    crown: '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M3 18h18l-1.5-10-4.5 4-3-6-3 6-4.5-4z"/></svg>',
    play: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M7 4v16l13-8z"/></svg>',
    flame: '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M12 2s5 5 5 10a5 5 0 0 1-10 0c0-2 1-3.5 2-4.5 0 2 1 3 2 3 0-3-1-5 1-8.5z"/></svg>',
  };
  const tierIx = (id) => TIERS.findIndex(([, ids]) => ids.includes(id));
  const starRow = (n, size) => `<span class="stars" aria-label="${n} of 3 stars">${[0, 1, 2].map((i) => `<span class="${i < n ? 'on' : ''}">${starSvg(size)}</span>`).join('')}</span>`;
  const coinsLeft = (id, m) => { const st = m.stars || 0; let c = [1, 2, 3].filter((k) => k > st).reduce((a, k) => a + STAR_COINS[k], 0); if (LV[id].boss && st < NEED) c += BOSS_COINS; return c; };
  // the level to put in front of the player: first open level not yet at 3 stars
  function nextLevel() {
    const open = ORDER.filter((id) => { const m = HOME.byId.get(id); return m && !m.locked; });
    return open.find((id) => (HOME.byId.get(id).stars || 0) < 3) || open[open.length - 1] || ORDER[0];
  }
  function paintRank() {
    const s = Number(HOME.totalScore) || 0; const cur = RANKS.filter(([n]) => s >= n).pop(); const nr = nextRank(s);
    const pct = nr ? (s - cur[0]) / (nr[0] - cur[0]) : 1; const R = 38; const C = 2 * Math.PI * R;
    $('ccRank').innerHTML = `<svg class="cc-ring" viewBox="0 0 92 92" aria-hidden="true"><circle cx="46" cy="46" r="${R}" fill="none" stroke="var(--hair2)" stroke-width="9"/><circle cx="46" cy="46" r="${R}" fill="none" stroke="var(--blue)" stroke-width="9" stroke-linecap="round" stroke-dasharray="${(C * pct).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 46 46)"/><text x="46" y="51" text-anchor="middle" fill="var(--on)" font-family="JetBrains Mono, monospace" font-weight="700" font-size="16">${Math.round(pct * 100)}%</text></svg>
      <div class="cc-rk"><small>Rank</small><b>${esc(cur[1])}</b><span class="dim">${nr ? `${(nr[0] - s).toLocaleString('en-US')} points to ${esc(nr[1])}` : 'Top rank'}</span><span class="dim">Score <b class="mono">${s.toLocaleString('en-US')}</b></span></div>`;
  }
  function paintStreak() {
    const n = Number(HOME.streak) || 0;
    $('ccStreak').innerHTML = `<small><span class="cc-flame">${ICO.flame}</span> Daily streak</small><b class="mono cc-big">${n} day${n === 1 ? '' : 's'}</b><span class="cc-pips" aria-hidden="true">${Array.from({ length: 7 }, (_, i) => `<i class="${i < Math.min(n, 7) ? 'on' : ''}"></i>`).join('')}</span><span class="dim">Finish a level today to ${n ? 'keep it going' : 'start one'}</span>`;
  }
  function paintTrack() {
    const ids = ORDER.filter((id) => HOME.byId.has(id));
    const reach = ids.reduce((a, id, i) => (HOME.byId.get(id).locked ? a : i), 0);
    const chapters = TIERS.map(([t, tids], ti) => { const n = tids.filter((id) => HOME.byId.has(id)).length; return n ? `<div style="color:${TIER_COL[ti]};grid-column:span ${n}">${esc(t)}</div>` : ''; }).join('');
    const cols = ids.map((id, i) => {
      const m = HOME.byId.get(id); const st = m.stars || 0; const ti = tierIx(id); const boss = LV[id].boss; const left = coinsLeft(id, m);
      const style = m.locked ? '' : boss ? 'background:linear-gradient(160deg,#ffd987,#b97d0b);color:#3a2600' : `background:${TIER_COL[ti]};color:#06101e`;
      return `<div class="cc-col"><span class="cc-rw${left ? '' : ' got'}">${left ? `+${left}` : '✓ earned'}</span><span class="cc-ln${i <= reach ? ' on' : ''}"></span><button class="cc-nd${m.locked ? ' locked' : ''}${boss ? ' boss' : ''}" type="button" data-sel="${id}" aria-pressed="${id === HOME.sel}" style="${style}" aria-label="${esc(LV[id].title)}${m.locked ? ', locked' : `, ${st} of 3 stars`}">${boss ? ICO.crown : m.locked ? ICO.lock : id}</button><span class="cc-nm">${esc(LV[id].title)}${!m.locked && st ? `<br>${starRow(st, 11)}` : ''}</span></div>`;
    }).join('');
    $('path').innerHTML = `<div class="cc-ch" style="grid-template-columns:repeat(${ids.length}, var(--cc-w))">${chapters}</div><div class="cc-rail" style="grid-template-columns:repeat(${ids.length}, var(--cc-w))">${cols}</div>`;
    const cur = $('path').querySelector('[aria-pressed="true"]');
    if (cur) $('path').scrollLeft = Math.max(0, cur.parentElement.offsetLeft - $('path').clientWidth / 2 + 40);
  }
  function paintLevel(id) {
    const info = LV[id]; const m = HOME.byId.get(id); if (!info || !m) return;
    const st = m.stars || 0; const left = coinsLeft(id, m);
    const kinds = [...new Set(m.kinds)].map((k) => KIND_NAME[k]);
    $('ccLvl').innerHTML = `<div class="cc-eye"><span class="eyebrow">${esc(TIERS[tierIx(id)][0])} · ${info.boss ? 'boss level' : `level ${id}`}</span>${m.locked ? '<span class="tag">Locked</span>' : starRow(st, 16)}</div>
      <h2>${esc(info.title)}</h2><p class="cc-sub">${esc(info.sub)}</p>
      <div class="cc-split"><div class="cc-schem">${SCHEM[info.schem] || SCHEM.trend}</div><ol class="cc-learn">${(info.learn || []).map(([b], i) => `<li><span class="n">${i + 1}</span><span>${linkify(b)}</span></li>`).join('')}</ol></div>
      <div class="cc-chips">${kinds.map((k) => `<span class="chip">${esc(k)}</span>`).join('')}<span class="chip cc-gold">${left ? `+${left} coins to earn` : 'All coins earned'}</span></div>
      ${m.locked ? `<div class="cc-lock">${ICO.lock}<span>To unlock: ${needText(m.locked)}</span><span class="cc-goal" aria-hidden="true"><i style="width:${Math.round((m.locked.have / m.locked.of) * 100)}%"></i></span></div>`
        : `<button class="btn cc-go" type="button" id="ccGo">${ICO.play} ${st ? 'Play again' : 'Start level'} · ${m.n} rounds</button>`}`;
    if ($('ccGo')) $('ccGo').onclick = () => intro(id);
  }
  // pick a level on the track: show it in the big panel; tapping it again opens it
  $('path').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sel]'); if (!b) return;
    const id = Number(b.dataset.sel); const m = HOME.byId && HOME.byId.get(id); if (!m) return;
    if (id === HOME.sel && !m.locked) { intro(id); return; }
    HOME.sel = id; paintLevel(id);
    $('path').querySelectorAll('[data-sel]').forEach((x) => x.setAttribute('aria-pressed', String(Number(x.dataset.sel) === id)));
    const r = $('ccLvl').getBoundingClientRect();
    if (r.top < 0 || r.top > window.innerHeight * 0.6) $('ccLvl').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  });
  function paintBoard() {
    const b = HOME.board || { top: [] }; const cols = ['#e0581c', '#a26bfa', '#2d7ff9', '#1fae7a', '#d43f8d', '#c99a1d', '#3aa0c8', '#7a6cf0'];
    const rows = b.top.map((p) => `<div class="row${p.me ? ' me' : ''}${p.rank === 1 ? ' top1' : ''}"><span class="rk">${p.rank}</span><span class="av" style="background:${cols[p.rank % cols.length]}">${esc(String(p.name || '?')[0].toUpperCase())}</span><span class="nm">${esc(p.name || 'Player')}${p.me ? '<small>You</small>' : ''}</span><span class="sc">${Number(p.score).toLocaleString('en-US')}</span></div>`);
    if (b.me && !b.top.some((p) => p.me)) rows.push(`<div class="row me"><span class="rk">${b.me.rank}</span><span class="av" style="background:var(--blue)">Y</span><span class="nm">You</span><span class="sc">${Number(b.me.score).toLocaleString('en-US')}</span></div>`);
    $('board').innerHTML = rows.length ? rows.join('') : '<p class="fine">No scores yet this week. Finish a level to be first on the board.</p>';
  }
  $('resetAcct').onclick = async () => { try { const r = await call('/api/school/reset-balance', {}); HOME.balance = r.balance; $('hBal').textContent = money(r.balance); TW.toast('Practice balance reset to $10,000', 'success'); } catch (e) { fail(e); } };

  function intro(id) {
    const info = LV[id]; const meta = HOME.levels.find((x) => x.id === id); if (!meta) return;
    screen('scrIntro');
    const tier = TIERS.find(([, ids]) => ids.includes(id))[0];
    $('introEye').textContent = info.boss ? `${tier} · boss level` : `Level ${id} · ${tier}`;
    $('introTitle').textContent = info.title;
    $('introSchem').innerHTML = SCHEM[info.schem] || SCHEM.trend;
    $('introLearn').innerHTML = info.learn.map(([b, t], i) => `<li><span class="n">${i + 1}</span><span><b>${linkify(b)}.</b> ${linkify(t)}</span></li>`).join('');
    $('introKinds').innerHTML = meta.kinds.map((k, i) => `<span class="chip${k === 'call' ? '' : ' concept'}">${i + 1}. ${esc(KIND_NAME[k])}</span>`).join('');
    const s = meta.stats;
    $('introHonest').innerHTML = s ? 'Every chart is a real moment from the game\'s price data, picked fresh each time you play. The trade rounds are clean examples, and the last chart is a textbook setup that lost: that happens a lot, and the stop is what keeps it small.' : info.boss ? 'No new lessons here: everything from this tier, mixed up, on charts you have not seen.' : 'The numbers in this level come from simulations and from backtests on the game\'s own data.';
    $('introPro').innerHTML = `<p>${linkify(info.pro)}</p>${s ? `<div class="btstats"><div><b>${s.n}</b><span>setups found</span></div><div><b>${Math.round(s.win * 100)}%</b><span>hit the target first</span></div><div><b class="${s.exp > 0 ? 'ok-t' : s.exp < 0 ? 'no-t' : ''}">${s.exp > 0 ? '+' : ''}${s.exp.toFixed(2)}R</b><span>expectancy per trade</span></div></div>
      <p class="fine">Backtest of this level's exact rule on every setup it found in the game's data: 5 markets, about 7 months, each trade held until the stop or the target. No costs or spread included. A result near 0R means no proven edge.</p>` : ''}`;
    $('introGo').textContent = `Start · ${meta.n} rounds`; $('introGo').disabled = false;
    $('introGo').onclick = () => { Snd.init(); start(id); };
  }
  $('introBack').onclick = home;
  $('playBack').onclick = () => { stopTimers(); home(); };

  // ---------- one play ----------
  const READ_MS = 10000; const PLAN_MS = 45000;
  let G = null; let tmr = null; let RID = 0;
  function stopTimers() { clearInterval(tmr); tmr = null; if (G) { clearInterval(G.planIv); G.cancel = true; } }
  async function start(id) {
    $('introGo').disabled = true; $('introGo').textContent = 'Loading charts';
    let res;
    try { res = await call('/api/school/start', { level: id }); } catch (e) { $('introGo').disabled = false; $('introGo').textContent = 'Try again'; fail(e); return; }
    stopTimers();
    G = { id, run: res.run, hearts: res.run.hearts, score: 0, res: [], cancel: false, rank0: rankOf(HOME.totalScore), end: null };
    $('side').innerHTML = ''; screen('scrPlay'); paintHud(); round(res.round);
  }
  function syncRun(run) { if (!run) return; const lost = run.hearts < G.hearts; G.run = run; G.hearts = run.hearts; G.score = run.score; paintHud(lost); }
  function paintHud(lostHeart) {
    const info = LV[G.id];
    $('hudTitle').textContent = info.boss ? info.title : `${G.id}. ${info.title}`;
    $('hudDots').innerHTML = Array.from({ length: G.run.total }, (_, i) => `<i class="${i < G.res.length ? (G.res[i] ? 'ok' : 'no') : i === G.run.k ? 'now' : ''}"></i>`).join('');
    $('hudHearts').innerHTML = [0, 1, 2].map((i) => `<span class="${i < G.hearts ? '' : 'off'}${lostHeart && i === G.hearts ? ' lose' : ''}">${heartSvg}</span>`).join('');
    $('hudScore').textContent = Number(HOME.totalScore + G.score).toLocaleString('en-US');
    $('hudBal').textContent = money(G.run.balance);
  }
  function flashBal(up) { const p = $('hudBalPill'); p.classList.remove('flash-up', 'flash-dn'); void p.offsetWidth; p.classList.add(up ? 'flash-up' : 'flash-dn'); }
  function caption(text, eyebrow) { const c = $('caption'); if (!text) { c.hidden = true; return; } c.hidden = false; c.innerHTML = `${eyebrow ? `<small>${esc(eyebrow)}</small>` : ''}<span>${linkify(text)}</span>`; c.classList.remove('in'); void c.offsetWidth; c.classList.add('in'); }
  function stamp(text, col) { const s = $('stamp'); s.textContent = text; s.style.color = col; s.className = 'stamp'; void s.offsetWidth; s.className = 'stamp show'; }
  function afterAnswer(resp, ok) { syncRun(resp.run); G.res.push(ok); if (resp.end) G.end = resp.end; paintHud(); }
  async function nextRound() {
    if (G.end) { endLevel(G.end); return; }
    $('rNext') && ($('rNext').disabled = true);
    try { const res = await call('/api/school/next', { run: G.run.id }); syncRun(res.run); round(res.round); } catch (e) { fail(e); home(); }
  }
  function resultPanel(title, pts, body) {
    const label = G.end ? (G.end.failed ? 'See result' : 'Finish level') : 'Next round';
    $('side').innerHTML = `<div class="panel"><div style="display:flex;align-items:center;justify-content:space-between;gap:8px"><h3>${esc(title)}</h3><span class="chip concept">+${pts} score</span></div>${body}
      <button class="btn btn-primary block" id="rNext" type="button">${label}</button></div>`;
    $('rNext').onclick = nextRound;
  }
  function roundHead(kind, extra) { return `<div class="chips"><span class="chip concept">Round ${G.run.k + 1} of ${G.run.total}</span><span class="chip">${esc(KIND_NAME[kind])}</span>${extra ? `<span class="chip">${esc(extra)}</span>` : ''}</div>`; }
  function countdown(ms, onTick, onEnd) {
    const t0 = performance.now(); let lastS = Math.ceil(ms / 1000) + 1; $('ring').hidden = false;
    clearInterval(tmr);
    tmr = setInterval(() => {
      const left = Math.max(0, ms - (performance.now() - t0)); const s = Math.ceil(left / 1000);
      $('ringArc').style.strokeDashoffset = String(169.6 * (1 - left / ms)); $('ringN').textContent = String(s);
      $('ring').classList.toggle('hot', s <= 3); $('ringArc').style.stroke = s <= 3 ? C.crush : C.gold;
      if (s !== lastS) { lastS = s; if (s > 0) Snd.tick(s <= 3); }
      if (onTick) onTick(left);
      if (left <= 0) { clearInterval(tmr); $('ring').hidden = true; onEnd(); }
    }, 100);
    return () => { clearInterval(tmr); $('ring').hidden = true; return Math.max(0, ms - (performance.now() - t0)); };
  }
  function showViz(on, label) { $('viz').hidden = !on; document.querySelector('.cs .chartbar .zoom').hidden = on; if (on) { $('cSym').innerHTML = esc(label); $('cTfs').innerHTML = ''; $('tfnote').hidden = true; } }
  async function answer(body) { return call('/api/school/answer', { run: G.run.id, k: G.run.k, answer: body }); }
  // the future candles arrive with the reveal; they join the chart for playback
  function addReveal(r, rv) { r.steps = rv.steps || []; r.book = rv.book || null; if (rv.future) r.views[r.tf] = r.views[r.tf].slice(0, r.freeze + 1).concat(rv.future); }

  // dispatcher
  function round(r) {
    G.r = r; G.playing = false; G.called = false; G.rid = ++RID; G.trade = null; G.reveal = null; G.t0 = performance.now();
    $('stamp').className = 'stamp'; caption(null); $('livepl').hidden = true; $('callout').hidden = true; $('ring').hidden = true; Chart.spot = null; Chart.slOnly = false; Chart.onTap = null; Chart.pitch = null;
    paintHud();
    if (['calc', 'sim', 'speed'].includes(r.kind)) { showViz(true, KIND_NAME[r.kind]); ({ calc: roundCalc, sim: roundSim, speed: roundSpeed })[r.kind](r); return; }
    showViz(false); Chart.load(r); Chart.draw();
    ({ call: roundCall, spot: roundSpot, stop: roundStop, skip: roundSkip })[r.kind](r);
  }

  // ---- call it ----
  function roundCall(r) {
    $('callout').hidden = false;
    $('side').innerHTML = `<div class="panel">${roundHead('call', `${r.name} · ${TFL[r.tf]}`)}
      <h3>What's the play?</h3><p>Read the chart. Check the bigger timeframes if you like. You have 10 seconds.</p>
      <div class="bs"><button class="buy" type="button" data-d="1">BUY<small>price goes up</small></button><button class="sell" type="button" data-d="-1">SELL<small>price goes down</small></button></div>
      <p class="hint">The lesson comes after you decide. A wrong call or no call costs a heart.</p></div>`;
    $('side').querySelectorAll('[data-d]').forEach((b) => { b.onclick = () => decide(Number(b.dataset.d)); });
    Snd.mode('tense'); G.leftMs = READ_MS;
    G.stopClock = countdown(READ_MS, (left) => { G.leftMs = left; }, () => decide(0));
  }
  function decide(d) {
    if (G.called) return;
    G.called = true; if (G.stopClock) G.stopClock();
    $('callout').hidden = true; $('ring').hidden = true;
    G.dir = d; G.readMs = Math.round(performance.now() - G.t0);
    if (!d) { stamp("TIME'S UP", C.gold); Snd.wrong(); submitCall(null); return; }
    Snd.press();
    plan();
  }
  async function submitCall(plan) {
    let resp;
    try { resp = await answer({ dir: G.dir, readMs: G.readMs, plan }); } catch (e) { fail(e); return; }
    const rv = resp.reveal; G.reveal = rv; addReveal(G.r, rv);
    afterAnswer(resp, rv.readOk);
    G.readOk = rv.readOk; G.speed = rv.speed;
    if (rv.trade) { G.trade = { ...rv.trade }; Chart.trade = G.trade; } else { G.trade = null; Chart.trade = null; }
    lesson(false);
  }
  // ---- the ticket (call it, phase 2) ----
  function plan() {
    const r = G.r; const d = G.dir; const e = r.views[r.tf][r.freeze][4]; const a = r.atr;
    const t = { dir: d, entry: e, sl: e - d * a * 1.5, tp: e + d * a * 1.5, lots: r.defLots };
    Chart.trade = t; Chart.editable = true; Chart.setTf(r.tf);
    Snd.mode('groove');
    const bal = G.run.balance;
    const maxLots = Math.max(r.chips[0], Math.floor((bal * 100) / (e * r.contract) * 100) / 100);
    $('side').innerHTML = `<div class="panel ticket">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px"><h3>Plan your trade</h3><span class="dirbadge" style="background:${d > 0 ? 'var(--spike)' : 'var(--crush)'}">${d > 0 ? 'BUY' : 'SELL'}</span></div>
      <div class="tline">Entry at market <b>${fmtP(e, r.dec)}</b> · ${esc(r.name)} · 1 lot = ${r.contract.toLocaleString('en-US')} ${r.contract === 1 ? 'x index' : r.contract === 100 ? 'oz' : 'units'}</div>
      <div class="trow"><span>Lots</span><div class="step"><button type="button" data-l="-1" aria-label="Fewer lots">&minus;</button><input id="tLots" inputmode="decimal" aria-label="Lot size"><button type="button" data-l="1" aria-label="More lots">+</button></div></div>
      <div class="lchips" id="tChips">${r.chips.map((c) => `<button type="button" data-c="${c}">${c}</button>`).join('')}<button type="button" class="r1" id="t1pct">Risk 1%</button></div>
      <div class="trow"><span>Stop</span><div class="step"><button type="button" data-s="-1" aria-label="Move stop down">&minus;</button><input id="tSl" inputmode="decimal" aria-label="Stop loss price"><button type="button" data-s="1" aria-label="Move stop up">+</button></div></div>
      <div class="trow"><span>Target</span><div class="step"><button type="button" data-t="-1" aria-label="Move target down">&minus;</button><input id="tTp" inputmode="decimal" aria-label="Take profit price"><button type="button" data-t="1" aria-label="Move target up">+</button></div></div>
      <div class="meter"><div><small>Risk</small><b id="mRisk"></b></div><div><small>Reward</small><b id="mRew"></b></div><div><small>Reward : risk</small><b id="mRR"></b></div><div><small>Of balance</small><b id="mPct"></b></div></div>
      <p class="hint">Drag the SL and TP lines on the chart, or use the buttons. Max ${maxLots} lots at 1:100.</p>
      <div class="timer" style="height:4px;border-radius:99px;background:var(--card2);overflow:hidden"><i id="planBar" style="display:block;height:100%;width:100%;background:var(--gold)"></i></div>
      <div style="display:grid;grid-template-columns:1fr auto;gap:8px"><button class="btn btn-primary" id="tPlace" type="button">Place trade</button><button class="btn ghost" id="tSkip" type="button">Just watch</button></div></div>`;
    const inc = a * 0.1;
    const paint = (from) => {
      t.lots = Math.max(r.chips[0], Math.min(maxLots, Math.round(t.lots * 100) / 100));
      if (from !== 'lots') $('tLots').value = String(t.lots);
      if (from !== 'sl') $('tSl').value = fmtP(t.sl, r.dec).replace(/,/g, '');
      if (from !== 'tp') $('tTp').value = fmtP(t.tp, r.dec).replace(/,/g, '');
      const risk = Math.abs(t.entry - t.sl) * t.lots * r.contract; const rew = Math.abs(t.tp - t.entry) * t.lots * r.contract; const rr = Math.abs(t.tp - t.entry) / Math.abs(t.entry - t.sl); const pct = (risk / bal) * 100;
      $('mRisk').textContent = money(-risk); $('mRew').textContent = money(rew, true);
      $('mRR').textContent = `${rr.toFixed(2)} : 1`; $('mRR').className = rr >= (r.rrMin || 2) - 0.05 ? 'good' : rr < 1 ? 'warn' : '';
      $('mPct').textContent = `${pct.toFixed(1)}%`; $('mPct').className = pct > 2 ? 'warn' : 'good';
      $('tChips').querySelectorAll('[data-c]').forEach((b) => b.classList.toggle('on', Number(b.dataset.c) === t.lots));
      Chart.draw();
    };
    Chart.onTrade = () => paint();
    $('side').querySelectorAll('[data-l]').forEach((b) => { b.onclick = () => { const st = t.lots < 1 ? 0.01 : 0.1; t.lots += Number(b.dataset.l) * st; paint(); }; });
    $('side').querySelectorAll('[data-c]').forEach((b) => { b.onclick = () => { t.lots = Number(b.dataset.c); paint(); }; });
    $('t1pct').onclick = () => { const per = Math.abs(t.entry - t.sl) * r.contract; t.lots = Math.floor(((bal * 0.01) / per) * 100) / 100; paint(); };
    const clampSide = () => { const g2 = a * 0.1; if (d > 0) { t.sl = Math.min(t.sl, t.entry - g2); t.tp = Math.max(t.tp, t.entry + g2); } else { t.sl = Math.max(t.sl, t.entry + g2); t.tp = Math.min(t.tp, t.entry - g2); } };
    $('side').querySelectorAll('[data-s]').forEach((b) => { b.onclick = () => { t.sl += Number(b.dataset.s) * inc; clampSide(); paint(); }; });
    $('side').querySelectorAll('[data-t]').forEach((b) => { b.onclick = () => { t.tp += Number(b.dataset.t) * inc; clampSide(); paint(); }; });
    $('tLots').oninput = () => { const v = Number($('tLots').value); if (v > 0) { t.lots = v; paint('lots'); } };
    $('tSl').onchange = () => { const v = Number($('tSl').value); if (v > 0) { t.sl = v; clampSide(); } paint(); };
    $('tTp').onchange = () => { const v = Number($('tTp').value); if (v > 0) { t.tp = v; clampSide(); } paint(); };
    paint();
    const t0 = performance.now(); let done = false;
    const place = (go) => {
      if (done) return; done = true;
      clearInterval(G.planIv); Chart.editable = false; Chart.onTrade = null; Chart.trade = null;
      if (go) Snd.place();
      $('tPlace').disabled = true; $('tSkip').disabled = true;
      submitCall(go ? { sl: t.sl, tp: t.tp, lots: t.lots } : null);
    };
    clearInterval(G.planIv); G.planIv = setInterval(() => { const bar = $('planBar'); if (!bar) { clearInterval(G.planIv); return; } const left = Math.max(0, PLAN_MS - (performance.now() - t0)); bar.style.width = `${(left / PLAN_MS) * 100}%`; if (left <= 0) place(true); }, 200);
    $('tPlace').onclick = () => place(true);
    $('tSkip').onclick = () => place(false);
  }

  // ---- spot it ----
  function roundSpot(r) {
    Snd.mode('tense');
    $('side').innerHTML = `<div class="panel">${roundHead('spot', `${r.name} · ${TFL[r.tf]}`)}
      <h3>${linkify(r.q)}</h3><p>Tap it on the chart. Zoom and scroll first if you need to. 15 seconds.</p>
      <p class="hint">Close counts: within about a candle and a little price either side.</p></div>`;
    caption(r.q, 'Spot it');
    Chart.spot = { target: null, mark: null, show: false };
    let done = false;
    const finish = async (tap) => {
      if (done) return; done = true; G.stopClock(); Chart.onTap = null;
      let resp;
      try { resp = await answer(tap ? { i: tap.i, p: tap.p } : {}); } catch (e) { fail(e); return; }
      const rv = resp.reveal; addReveal(r, rv); afterAnswer(resp, rv.ok || rv.near);
      Chart.spot = { target: rv.target, mark: tap ? { ...tap, ok: rv.ok } : null, show: true };
      Chart.reveal = 0; Chart.draw();
      stamp(rv.ok ? 'FOUND IT' : rv.near ? 'CLOSE' : tap ? 'MISSED' : "TIME'S UP", rv.ok ? C.spike : rv.near ? C.gold : C.crush);
      if (rv.ok) Snd.right(); else Snd.wrong();
      Chart.focusSetup(); Chart.draw();
      const steps = r.steps; let k = -1; let fin = false; const rid = G.rid;
      const title = rv.ok ? 'Spotted' : rv.near ? 'Nearly' : 'Here it is';
      const go = () => {
        if (G.cancel || fin || rid !== G.rid) return;
        k += 1;
        if (k >= steps.length) { fin = true; caption(null); resultPanel(title, rv.pts, `<p>${rv.ok ? 'Right on it.' : rv.near ? 'Close: the green box shows the exact spot.' : 'The green box shows where it was.'}</p>`); return; }
        caption(steps[k].cap, `Why · ${k + 1} of ${steps.length}`);
        Chart.animateStep(k, DRAW_MS, () => setTimeout(go, holdMs(steps[k].cap) * 0.8));
      };
      $('side').innerHTML = `<div class="panel"><h3>${title}</h3><div class="lesson">${steps.map((s, i) => `<div><i>${i + 1}</i><span>${linkify(s.cap)}</span></div>`).join('')}</div><button class="btn ghost" id="spSkip" type="button">Skip</button></div>`;
      $('spSkip').onclick = () => { k = steps.length - 1; Chart.steps = steps.length; Chart.stepP = 1; Chart.draw(); go(); };
      setTimeout(go, 900);
    };
    Chart.onTap = (tap) => finish(tap);
    G.stopClock = countdown(15000, null, () => finish(null));
  }

  // ---- place the stop ----
  function roundStop(r) {
    const e = r.views[r.tf][r.freeze][4]; const d = r.dir;
    const t = { dir: d, entry: e, sl: e - d * r.atr * 0.4, tp: r.target, lots: r.defLots };
    Chart.trade = t; Chart.editable = true; Chart.slOnly = true; Chart.draw();
    Snd.mode('tense');
    $('side').innerHTML = `<div class="panel">${roundHead('stop', `${r.name} · ${TFL[r.tf]}`)}
      <h3>The plan is to ${d > 0 ? 'buy' : 'sell'} here. Where does the stop loss go?</h3>
      <p>Drag the red SL line to the price that proves the idea wrong. The target is fixed. 20 seconds.</p>
      <div class="trow"><span>Stop</span><div class="step"><button type="button" data-s="-1" aria-label="Move stop down">&minus;</button><input id="tSl" inputmode="decimal" aria-label="Stop loss price"><button type="button" data-s="1" aria-label="Move stop up">+</button></div></div>
      <button class="btn btn-primary block" id="slGo" type="button">Lock it in</button></div>`;
    const paint = () => { $('tSl').value = fmtP(t.sl, r.dec).replace(/,/g, ''); Chart.draw(); };
    Chart.onTrade = paint;
    const clamp = () => { if (d > 0) t.sl = Math.min(t.sl, e - r.atr * 0.1); else t.sl = Math.max(t.sl, e + r.atr * 0.1); };
    $('side').querySelectorAll('[data-s]').forEach((b) => { b.onclick = () => { t.sl += Number(b.dataset.s) * r.atr * 0.1; clamp(); paint(); }; });
    $('tSl').onchange = () => { const v = Number($('tSl').value); if (v > 0) { t.sl = v; clamp(); } paint(); };
    paint();
    let done = false;
    const lock = async () => {
      if (done) return; done = true; G.stopClock(); Chart.editable = false; Chart.onTrade = null;
      $('slGo').disabled = true;
      let resp;
      try { resp = await answer({ sl: t.sl }); } catch (e2) { fail(e2); return; }
      const rv = resp.reveal; G.reveal = rv; addReveal(r, rv); afterAnswer(resp, rv.beyond);
      G.trade = { ...rv.trade }; Chart.trade = G.trade; G.readOk = true;
      stamp(rv.beyond && !rv.tooWide ? 'GOOD STOP' : rv.tooWide ? 'TOO WIDE' : 'TOO TIGHT', rv.beyond && !rv.tooWide ? C.spike : rv.tooWide ? C.gold : C.crush);
      if (rv.beyond && !rv.tooWide) Snd.right(); else Snd.wrong();
      lesson(true);
    };
    $('slGo').onclick = lock;
    G.stopClock = countdown(20000, null, lock);
  }

  // ---- take or skip ----
  function roundSkip(r) {
    const p = r.pitch; const e = r.views[r.tf][r.freeze][4];
    Chart.pitch = { entry: e, stop: p.stop, target: p.target }; Chart.draw();
    Snd.mode('tense');
    const rr = Math.abs(p.target - e) / Math.abs(e - p.stop);
    $('side').innerHTML = `<div class="panel">${roundHead('skip', `${r.name} · ${TFL[r.tf]}`)}
      <h3>${esc(p.trader)} wants to ${p.dir > 0 ? 'buy' : 'sell'} here.</h3>
      <p>Stop ${fmtP(p.stop, r.dec)} · target ${fmtP(p.target, r.dec)} · reward to risk ${rr.toFixed(1)} : 1. Is this a good trade plan? Check the structure, the stop and the target. 20 seconds.</p>
      <div class="bs"><button class="buy" type="button" data-a="1">TAKE<small>good plan</small></button><button class="sell" type="button" data-a="0">SKIP<small>something is off</small></button></div></div>`;
    let done = false;
    const decideSkip = async (take) => {
      if (done) return; done = true; G.stopClock();
      $('side').querySelectorAll('[data-a]').forEach((b) => { b.disabled = true; });
      let resp;
      try { resp = await answer({ take }); } catch (e2) { fail(e2); return; }
      const rv = resp.reveal; addReveal(r, rv); afterAnswer(resp, rv.ok);
      stamp(rv.ok ? 'GOOD CALL' : 'WRONG CALL', rv.ok ? C.spike : C.crush);
      if (rv.ok) Snd.right(); else Snd.wrong();
      const pp = rv.pitch;
      const why = { tight: `The stop sits inside the structure. The textbook stop is at ${fmtP(rv.book.stop, r.dec)}: normal noise can hit this one before the idea is proven wrong.`, rr: `The target only makes as much as the stop loses (1 : 1). This style needs about ${rv.rrMin} : 1 to pay for its losers.`, against: `This trade goes against the read: the chart says ${rv.book.dir > 0 ? 'buy' : 'sell'}. The stop and target look fine, but the direction is wrong.` }[rv.flaw] || 'Direction, stop beyond the structure and target all check out. A good plan.';
      const outcome = pp.how === 'target' ? `hit its target after ${pp.at} candles` : pp.how === 'stop' ? `hit its stop after ${pp.at} candles` : 'was still open when the data ran out';
      const fut = r.views[r.tf].length - r.freeze - 1; let j = 0; const endAt = Math.min(fut, pp.at + 4);
      caption(`The pitched trade ${outcome}.`, 'What happened');
      $('side').innerHTML = `<div class="panel"><h3>${rv.ok ? 'Good call' : 'Not this time'}</h3><p>${linkify(why)}</p><p class="hint">Playing it out...</p></div>`;
      const stepFn = () => { if (G.cancel) return; j += 1; Chart.reveal = j; Chart.draw(); Snd.candle(); if (j < endAt) setTimeout(stepFn, reduced ? 0 : 40); else {
        const note = rv.good && pp.how === 'stop' ? 'A good plan can still lose. Over many trades the plan is what pays.' : !rv.good && pp.how === 'target' ? 'A flawed plan can still win once. Over many trades it costs money.' : '';
        caption(null);
        resultPanel(rv.ok ? 'Good call' : 'Not this time', rv.pts, `<p>${linkify(why)}</p><div class="mfe">${linkify(`${take ? 'You took it. ' : 'You skipped it. '}The trade ${outcome}${take ? ` (${pp.R > 0 ? '+' : ''}${pp.R.toFixed(1)}R).` : '.'} ${note}`)}</div><p class="fine">Decisions are scored on the plan, not the outcome.</p>`);
      } };
      setTimeout(stepFn, 600);
    };
    $('side').querySelectorAll('[data-a]').forEach((b) => { b.onclick = () => decideSkip(b.dataset.a === '1'); });
    G.stopClock = countdown(20000, null, () => decideSkip(false));
  }

  // ---- speed read ----
  function roundSpeed(r) {
    let k = 0; let right = 0; let streak = 0;
    Snd.mode('tense');
    $('side').innerHTML = `<div class="panel">${roundHead('speed')}<h3>Up, down or sideways?</h3><p>8 charts, 4 seconds each. Read the trend at a glance.</p>
      <div class="bs3"><button class="buy" type="button" data-v="up">UP</button><button class="flat" type="button" data-v="range">RANGE</button><button class="sell" type="button" data-v="down">DOWN</button></div>
      <p class="hint" id="spdN"></p></div>`;
    let answered = false;
    const show = () => {
      const it = r.items[k]; answered = false;
      $('viz').innerHTML = `<div class="vizbox"><div class="vizt">${esc(it.name)} · 1h · chart ${k + 1} of ${r.items.length}</div>${candleSvg(it.bars)}</div>`;
      $('spdN').textContent = `${right} right so far${streak > 1 ? ` · streak ${streak}` : ''}`;
      G.stopClock = countdown(4000, null, () => pick(null));
    };
    const pick = async (v) => {
      if (answered) return; answered = true; G.stopClock();
      let resp;
      try { resp = await answer({ item: k, v }); } catch (e) { fail(e); return; }
      const rv = resp.reveal;
      if (rv.ok) { right += 1; streak += 1; Snd.right(); } else { streak = 0; Snd.wrong(); }
      stamp(rv.ok ? 'YES' : String(rv.ans).toUpperCase(), rv.ok ? C.spike : C.crush);
      k += 1;
      if (!rv.done) { setTimeout(show, 650); return; }
      afterAnswer(resp, rv.right >= 5);
      setTimeout(() => resultPanel('Speed read', rv.pts, `<p>${rv.right} of ${rv.total} right.${rv.right === rv.total ? ' Perfect: +50 bonus.' : ''}</p><p class="hint">${linkify('Up = higher highs and higher lows. Down = lower highs and lower lows. Range = price going sideways between a high and a low.')}</p>`), 700);
    };
    $('side').querySelectorAll('[data-v]').forEach((b) => { b.onclick = () => pick(b.dataset.v); });
    show();
  }

  // ---- quant question and simulation ----
  function choice(r, limit, extraHtml, onReady) {
    let done = false;
    const pick = async (i) => {
      if (done) return; done = true; G.stopClock();
      $('side').querySelectorAll('[data-o]').forEach((b) => { b.disabled = true; });
      let resp;
      try { resp = await answer({ option: i }); } catch (e) { fail(e); return; }
      const rv = resp.reveal; afterAnswer(resp, rv.ok);
      $('side').querySelectorAll('[data-o]').forEach((b) => { const n = Number(b.dataset.o); if (n === rv.answer) b.classList.add('right'); else if (n === i) b.classList.add('wrong'); });
      stamp(rv.ok ? 'CORRECT' : i == null ? "TIME'S UP" : 'NOT QUITE', rv.ok ? C.spike : C.crush);
      if (rv.ok) Snd.right(); else Snd.wrong();
      if (rv.viz && r.kind === 'calc') $('viz').innerHTML = `<div class="vizbox"><div class="vizt">${esc(rv.viz.title)}</div>${vizSvg(rv.viz, true)}</div>`;
      setTimeout(() => resultPanel(rv.ok ? 'Correct' : 'The answer', rv.pts, `<p><b>${esc(rv.options[rv.answer])}</b></p><p>${linkify(rv.explain)}</p>`), 500);
    };
    $('side').innerHTML = `<div class="panel">${roundHead(r.kind)}<h3>${linkify(r.q)}</h3>${extraHtml || ''}<div class="opts">${r.options.map((o, i) => `<button class="opt" type="button" data-o="${i}">${esc(o)}</button>`).join('')}</div><p class="hint">${limit / 1000} seconds. Tap underlined words for definitions.</p></div>`;
    $('side').querySelectorAll('[data-o]').forEach((b) => { b.onclick = () => pick(Number(b.dataset.o)); });
    if (onReady) onReady();
    G.stopClock = countdown(limit, null, () => pick(null));
  }
  function roundCalc(r) {
    Snd.mode('groove');
    $('viz').innerHTML = r.viz ? `<div class="vizbox"><div class="vizt">${esc(r.viz.title)}</div>${vizSvg(r.viz, false)}</div>` : `<div class="vizbox"><div class="vizq">${linkify(r.q)}</div></div>`;
    choice(r, 30000);
  }
  function mcRun(win, R, risk, n, runs) {
    const out = [];
    for (let k = 0; k < runs; k++) { let eq = 1; let peak = 1; let dd = 0; const c = [1]; for (let i = 0; i < n; i++) { eq *= 1 + (Math.random() < win ? R * risk : -risk); peak = Math.max(peak, eq); dd = Math.max(dd, 1 - eq / peak); c.push(eq); } out.push({ c, dd, eq }); }
    return out;
  }
  function roundSim(r) {
    Snd.mode('groove');
    let risk = r.risk;
    const draw = () => {
      const runs = mcRun(r.win, r.R, risk, 100, 24);
      const dds = runs.map((x) => x.dd).sort((a, b) => a - b);
      $('viz').innerHTML = `<div class="vizbox"><div class="vizt">24 random runs of 100 trades · ${Math.round(r.win * 100)}% win · ${r.R}R winners · ${Math.round(risk * 100)}% risk</div>${vizSvg({ t: 'curves', curves: runs.map((x) => x.c) }, true)}<div class="vizn">Median worst drawdown ${Math.round(dds[12] * 100)}% · worst run ${Math.round(dds[23] * 100)}% · runs ending below start ${runs.filter((x) => x.eq < 1).length} of 24</div></div>`;
    };
    choice(r, 45000, `<div class="lchips" id="simRisk">${[0.01, 0.02, 0.05, 0.1].map((v) => `<button type="button" data-r="${v}" class="${v === risk ? 'on' : ''}">${v * 100}% risk</button>`).join('')}<button type="button" class="r1" id="simRun">Run again</button></div><p class="hint">Change the risk and rerun as often as you like, then answer.</p>`, () => {
      $('side').querySelectorAll('[data-r]').forEach((b) => { b.onclick = () => { risk = Number(b.dataset.r); $('side').querySelectorAll('[data-r]').forEach((x) => x.classList.toggle('on', x === b)); draw(); }; });
      $('simRun').onclick = draw;
      draw();
    });
  }

  // ---- the lesson, drawn on the chart ----
  const DRAW_MS = 550; const holdMs = (cap) => Math.max(1900, cap.length * 36);
  function lesson(stopRound) {
    const r = G.r; Snd.mode('calm');
    Chart.setTf(r.tf); Chart.focusSetup(); Chart.draw();
    const right = G.readOk;
    if (!stopRound) {
      stamp(right ? (r.book.dir > 0 ? 'BUY' : 'SELL') : G.dir ? 'NOT QUITE' : "TIME'S UP", right ? C.spike : C.crush);
      if (right) Snd.right(); else Snd.wrong();
    }
    $('side').innerHTML = `<div class="panel"><div style="display:flex;align-items:center;justify-content:space-between;gap:8px"><h3>${stopRound ? 'Where the stop belongs' : right ? 'Good read' : 'The textbook read'}</h3><span class="dirbadge" style="background:${r.book.dir > 0 ? 'var(--spike)' : 'var(--crush)'}">${r.book.dir > 0 ? 'BUY' : 'SELL'}</span></div>
      <div class="lesson" id="lsList">${r.steps.map((s, i) => `<div data-k="${i}"><i>${i + 1}</i><span>${linkify(s.cap)}</span></div>`).join('')}</div>
      <p class="hint">Tap any underlined word for a quick definition.</p>
      <div style="display:grid;grid-template-columns:1fr auto;gap:8px"><button class="btn ghost" id="lsNext" type="button">Next step</button><button class="btn ghost" id="lsSkip" type="button">Skip to result</button></div></div>`;
    let k = -1; let busy = false; let hold = null; const rid = G.rid;
    const go = () => {
      clearTimeout(hold);
      if (G.cancel || G.playing || rid !== G.rid) return;
      k += 1;
      if (k >= r.steps.length) { G.playing = true; $('lsNext').disabled = true; $('lsSkip').disabled = true; if (Chart.tf !== r.tf) Chart.setTf(r.tf); setTimeout(playOut, 450); return; }
      $('lsList').querySelectorAll('[data-k]').forEach((el) => { const n = Number(el.dataset.k); el.className = n < k ? 'done' : n === k ? 'cur' : ''; });
      const st = r.steps[k];
      if (st.tf && Chart.tf !== st.tf) Chart.setTf(st.tf);
      else if (!st.tf && Chart.tf !== r.tf) { Chart.setTf(r.tf); Chart.focusSetup(); }
      caption(st.cap, `Step ${k + 1} of ${r.steps.length}${st.tf ? ` · ${TFL[st.tf]} chart` : ''}`);
      if (st.ann.some((a) => a.t === 'idea')) Chart.showIdea = true;
      busy = true; Snd.draw();
      Chart.animateStep(k, DRAW_MS, () => { busy = false; hold = setTimeout(go, holdMs(st.cap)); });
    };
    $('lsNext').onclick = () => { if (!busy) go(); };
    $('lsSkip').onclick = () => { if (G.playing) return; clearTimeout(hold); k = r.steps.length - 1; Chart.steps = r.steps.length; Chart.stepP = 1; Chart.showIdea = true; if (Chart.tf !== r.tf) Chart.setTf(r.tf); Chart.draw(); go(); };
    setTimeout(go, 700);
  }

  // ---- the real candles play out until the stop, the target, or your own close ----
  function playOut() {
    if (G.cancel) return;
    const r = G.r; const fut = r.views[r.tf].slice(r.freeze + 1); const t = G.trade;
    caption(t ? 'Your trade is live. It runs until your stop or your target, or until you close it.' : 'Watch what really happened.', 'Playback'); Snd.mode('groove');
    Chart.off = 0;
    let j = 0; let res = null; let fast = false; let closeReq = false;
    const ext = { best: 0, worst: 0 };
    const pl = (price) => (price - t.entry) * t.dir * t.lots * r.contract;
    if (t) $('livepl').hidden = false;
    $('side').innerHTML = `<div class="panel"><h3>${t ? 'Trade running' : 'Playback'}</h3>
      <p>${t ? `${t.dir > 0 ? 'Buy' : 'Sell'} ${t.lots} lots from ${fmtP(t.entry, r.dec)}. Stop ${fmtP(t.sl, r.dec)}, target ${fmtP(t.tp, r.dec)}.` : 'No trade on this one. Watch how the textbook trade does.'}</p>
      <div class="pbctl"><button class="btn ghost" id="pbFast" type="button">Fast forward</button>${t ? '<button class="btn btn-primary" id="pbClose" type="button">Close now</button>' : '<button class="btn btn-primary" id="pbEnd" type="button">Skip to end</button>'}</div>
      <p class="hint">${t ? 'Closing early is allowed: real traders often take profit when price starts turning.' : ''}</p></div>`;
    $('pbFast').onclick = () => { fast = !fast; $('pbFast').textContent = fast ? 'Normal speed' : 'Fast forward'; };
    if (t) $('pbClose').onclick = () => { closeReq = true; };
    else $('pbEnd').onclick = () => { fast = true; };
    const stepFn = () => {
      if (G.cancel) return;
      j += 1; Chart.reveal = j; const b = fut[j - 1];
      if (t && !res && b) {
        const fav = t.dir > 0 ? b[2] : b[3]; const adv = t.dir > 0 ? b[3] : b[2];
        const hitS = t.dir > 0 ? b[3] <= t.sl : b[2] >= t.sl; const hitT = t.dir > 0 ? b[2] >= t.tp : b[3] <= t.tp;
        if (pl(hitT ? t.tp : fav) > ext.best && !hitS) ext.best = pl(hitT ? t.tp : fav);
        if (pl(hitS ? t.sl : adv) < ext.worst) ext.worst = pl(hitS ? t.sl : adv);
        if (hitS) res = { how: 'stop', at: j, price: t.sl }; else if (hitT) res = { how: 'target', at: j, price: t.tp };
        else if (closeReq) res = { how: 'manual', at: j, price: b[4] };
        const now = res ? pl(res.price) : pl(b[4]);
        const lp = $('livepl'); lp.textContent = money(now, true); lp.style.color = now >= 0 ? C.spike : C.crush;
        if (res) { Chart.exit = res; if (pl(res.price) > 0) Snd.cash(); else Snd.loss(); }
      }
      if (j % (fast ? 4 : 1) === 0) Snd.candle();
      Chart.draw();
      const stopAt = t ? (res ? Math.min(fut.length, res.at + 4) : fut.length) : Math.min(fut.length, (r.book ? r.book.at : 18) + 6);
      const delay = reduced ? 0 : (fast ? 12 : j < 20 ? 85 : 45);
      if (j < stopAt) setTimeout(stepFn, delay);
      else settleRound(res || (t ? { how: 'time', at: j, price: fut[j - 1][4] } : null), ext);
    };
    setTimeout(stepFn, 400);
  }
  async function settleRound(res, ext) {
    let pnl = 0;
    if (G.trade) {
      try {
        const s = await call('/api/school/settle', { run: G.run.id, k: G.run.k, closeAt: res && res.how === 'manual' ? res.at : undefined });
        pnl = s.pnl; if (s.res) res = s.res; G.run.balance = s.balance; HOME.balance = s.balance;
      } catch (e) { pnl = G.trade.pnl; }
      if (pnl) flashBal(pnl > 0);
    }
    finishRound(res, ext, pnl);
  }

  function finishRound(res, ext, pnl) {
    const r = G.r; const t = G.trade; const rv = G.reveal || {}; caption(null);
    const tfName = { m5: '5-minute', m15: '15-minute', h1: '1-hour', h4: '4-hour', d1: 'daily' }[r.tf];
    const isStop = r.kind === 'stop';
    paintHud();
    if (t) stamp(res.how === 'target' ? 'TARGET HIT' : res.how === 'stop' ? 'STOPPED OUT' : pnl >= 0 ? 'CLOSED IN PROFIT' : 'CLOSED', res.how === 'target' || (res.how !== 'stop' && pnl > 0) ? C.spike : res.how === 'stop' ? C.crush : C.gold);
    const book = r.book;
    const checks = (rv.checks || []).map((c) => {
      if (c.key === 'structure') return { ok: c.ok, label: 'Stop beyond the structure', why: !c.same ? 'Your trade went against the read, so the stop had no structure behind it.' : c.ok ? 'Your stop sat past the level that proves the idea wrong.' : c.tight ? `Too tight: the structure is at ${fmtP(book.stop, r.dec)}. Normal noise can stop you out.` : 'So wide that the risk stops making sense. Keep it just past the structure.' };
      if (c.key === 'atr') return { ok: c.ok, label: 'Stop 1.5 to 3 ATR away', why: `Your stop was ${c.value} ATR away. ${c.ok ? 'Room for normal noise, without paying for a huge stop.' : c.value < 1.5 ? 'Inside normal noise: random wiggles can stop you out.' : 'Wider than it needs to be, so your size has to shrink a lot.'}` };
      if (c.key === 'rr') return { ok: c.ok, label: `Reward at least ${c.need}x risk`, why: `Yours was ${Number(c.value).toFixed(2)} : 1. ${c.ok ? (c.need >= 2 ? 'One win pays for two losses.' : 'Right for this style, which wins more often with smaller targets.') : `This style needs about ${c.need} : 1 to pay for its losers.`}` };
      return { ok: c.ok, label: 'Risked 2% or less', why: `You risked ${money(c.value)}, ${c.pct}% of the balance. ${c.ok ? 'You can be wrong many times in a row and still be here.' : 'Five losses like that in a row is a quarter of the account.'}` };
    });
    const readPts = rv.readOk ? 100 + (rv.speed || 0) : 0;
    const honest = book && book.how === 'stop' ? 'The textbook read was right here and the setup still lost. That is normal. A stop past the structure and a small size turn it into a small, planned loss.' : rv.readOk && t && pnl < 0 ? 'Right read, but your stop or target was placed where the market could take it. Compare your lines with the textbook box.' : '';
    let reality = '';
    if (t && ext && res) {
      const hold = `${res.at} ${tfName} candle${res.at === 1 ? '' : 's'}`;
      if (res.how === 'target') reality = `Your target was hit after ${hold}. ${ext.worst < 0 ? `On the way, the trade was down as much as ${money(ext.worst)}: sitting through that is part of trading.` : 'It never went against you, which is rare.'}`;
      else if (res.how === 'stop') reality = `Stopped out after ${hold}. ${ext.best > 0 ? `At its best the trade was up ${money(ext.best)} before price reversed. Many traders move the stop to entry or take partial profit once a trade is well in profit.` : 'It never went your way. That happens: the stop did its job.'}`;
      else reality = `You closed after ${hold} at ${money(pnl, true)}. At its best the trade was up ${money(ext.best)}${ext.best > 0 && pnl > 0 ? `, so you kept ${Math.round((pnl / ext.best) * 100)}% of the best moment. Nobody sells the exact top` : ''}.`;
    }
    const stopRow = isStop ? `<div><span class="ic ${rv.beyond && !rv.tooWide ? 'ok-t' : 'no-t'}">${rv.beyond && !rv.tooWide ? '&#10003;' : '&#10007;'}</span><span><b>Your stop: ${fmtP(t.sl, r.dec)}</b>${linkify(rv.beyond && !rv.tooWide ? `Past the structure at ${fmtP(book.stop, r.dec)}, without wasting room. Size was set to risk 1%.` : rv.tooWide ? `Safe but wider than needed: the structure is at ${fmtP(book.stop, r.dec)}. A wide stop forces a smaller size.` : `Inside the structure: the idea is only wrong beyond ${fmtP(book.stop, r.dec)}. Noise can stop you out first.`)}</span><span class="pts">${rv.pts}</span></div>` : '';
    const readRow = isStop ? '' : `<div><span class="ic ${rv.readOk ? 'ok-t' : 'no-t'}">${rv.readOk ? '&#10003;' : '&#10007;'}</span><span><b>Read: ${book.dir > 0 ? 'buy' : 'sell'}</b>${rv.readOk ? `You called it${rv.speed ? `, with ${rv.speed} speed points` : ''}.` : G.dir ? 'You called the other side. Go back over the steps above.' : 'No call in time.'}</span><span class="pts">${readPts}</span></div>`;
    resultPanel(`Round ${G.run.k + 1} result`, rv.pts || 0, `
      <div class="resbig"><div><small>Trade</small><b class="${pnl > 0 ? 'ok-t' : pnl < 0 ? 'no-t' : ''}">${t ? money(pnl, true) : 'No trade'}</b></div><div><small>Practice balance</small><b>${money(G.run.balance)}</b></div></div>
      ${reality ? `<div class="mfe">${linkify(reality)}</div>` : ''}
      <div class="checks">${stopRow}${readRow}${checks.map((c) => `<div><span class="ic ${c.ok ? 'ok-t' : 'no-t'}">${c.ok ? '&#10003;' : '&#10007;'}</span><span><b>${linkify(c.label)}</b>${linkify(c.why)}</span><span class="pts">${c.ok ? 50 : 0}</span></div>`).join('')}</div>
      ${honest ? `<p class="honest">${linkify(honest)}</p>` : ''}
      <p class="hint">Textbook trade: stop ${fmtP(book.stop, r.dec)}, target ${fmtP(book.target, r.dec)}. It ${book.how === 'target' ? `hit the target after ${book.at} candles` : book.how === 'stop' ? `hit the stop after ${book.at} candles` : 'was still open when the data ran out'}.</p>`);
  }

  // ---- glossary: tap a term, or browse them all ----
  function showTip(id) {
    const [title, , def] = GLOSS[id]; const tip = $('tip');
    tip.hidden = false; tip.innerHTML = `<b>${esc(title)}</b>${esc(def)}<button class="icon-btn x" type="button" aria-label="Close definition">&times;</button>`;
    tip.querySelector('.x').onclick = () => { tip.hidden = true; };
    clearTimeout(showTip.t); showTip.t = setTimeout(() => { tip.hidden = true; }, 9000);
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('.cs .term');
    if (b) { e.stopPropagation(); showTip(Number(b.dataset.g)); return; }
    if (!e.target.closest('#tip')) $('tip').hidden = true;
  });
  function glossary() {
    const o = $('overlay'); o.hidden = false;
    const list = GLOSS.map((g, i) => [g, i]).sort((a, b) => a[0][0].localeCompare(b[0][0]));
    o.innerHTML = `<div class="ocard" style="text-align:left"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><h2 style="font-size:26px">Glossary</h2><button class="icon-btn" id="gClose" type="button" aria-label="Close glossary">&times;</button></div>
      <input class="gsearch" id="gSearch" type="search" placeholder="Search a term, e.g. order block" aria-label="Search the glossary">
      <div class="gloss" id="gList"></div></div>`;
    const paint = (q) => { const qq = q.trim().toLowerCase(); $('gList').innerHTML = list.filter(([g]) => !qq || g[0].toLowerCase().includes(qq) || g[1].some((a) => a.toLowerCase().includes(qq)) || g[2].toLowerCase().includes(qq)).map(([g]) => `<div><b>${esc(g[0])}</b>${esc(g[2])}</div>`).join('') || '<div>No match.</div>'; };
    paint(''); $('gSearch').oninput = () => paint($('gSearch').value);
    $('gClose').onclick = () => { o.hidden = true; };
  }
  $('glossHome').onclick = glossary;

  // ---- end of a level ----
  function endLevel(end) {
    const id = G.id; const info = LV[id]; const stars = end.stars; const failed = end.failed;
    HOME.totalScore = end.totalScore; HOME.balance = end.balance;
    const promoted = rankOf(end.totalScore) !== G.rank0;
    const nx = end.next && !end.nextLocked ? end.next : null;
    const unlockMsg = nx && stars >= NEED ? `<div class="unlock-note ok">Unlocked: <b>${esc(LV[nx].title)}</b></div>` : end.next && end.nextLocked ? `<div class="unlock-note">${esc(LV[end.next].title)} is locked. You need ${needText(end.nextLocked).replace(/^Get/, '')}. ${failed ? 'You ran out of hearts, so this run does not count yet.' : `You scored ${Math.round((end.score / end.max) * 100)}%; you need 60%.`} Play it again to unlock.</div>` : '';
    const delta = end.balance - end.balance0;
    Snd.mode('calm');
    const o = $('overlay'); o.hidden = false;
    o.innerHTML = `<div class="ocard"><div class="bigstars" aria-label="${stars} of 3 stars">${[0, 1, 2].map(() => `<span>${starSvg(66)}</span>`).join('')}</div>
      <h2>${failed ? 'Out of hearts' : info.boss && stars >= NEED ? 'Boss beaten' : stars === 3 ? 'Level mastered' : stars === 2 ? 'Strong level' : 'Level passed'}</h2>
      ${promoted ? `<div class="promo">Promoted to <b>${esc(rankOf(end.totalScore))}</b></div>` : ''}
      ${end.coins ? `<div class="promo">+${end.coins} coins${end.awards.includes('boss') ? ' (boss bonus included)' : ''}</div>` : ''}
      <div class="cs-stats"><div><b>${end.score}</b><span>score of ${end.max}</span></div><div><b>${end.log.filter((x) => x.ok).length}/${end.log.length}</b><span>rounds right</span></div><div><b class="${delta > 0 ? 'ok-t' : delta < 0 ? 'no-t' : ''}">${money(Math.round(delta), true)}</b><span>practice balance</span></div></div>
      <div class="rankup">${esc(rankOf(end.totalScore))} · ${end.streak}-day streak</div>
      <div class="album">${end.log.map((x) => `<div><span class="${x.ok ? 'ok-t' : 'no-t'}">${x.ok ? '&#10003;' : '&#10007;'}</span><span>${esc(x.label)}</span><span class="dim">+${x.pts}</span></div>`).join('')}</div>
      ${unlockMsg}
      <p class="fine">1 star = finished, 2 stars = 60% of the score (unlocks the next level), 3 stars = 80%. Coins are paid the first time you reach each star. The practice balance is play money and is never paid out.</p>
      <div class="acts"><button class="btn ghost" id="oMap" type="button">Path</button><button class="btn ghost" id="oAgain" type="button">Play again</button>${nx ? `<button class="btn btn-primary" id="oNext" type="button">Next: ${esc(LV[nx].title)}</button>` : ''}</div></div>`;
    const spans = o.querySelectorAll('.bigstars span'); for (let i = 0; i < stars; i++) setTimeout(() => { spans[i].classList.add('on'); Snd.star(i); }, 350 + i * 350);
    if (end.coins && TW.updatePlayerCache) call('/api/player/me').then((p) => { TW.updatePlayerCache(p.player || p); }).catch(() => {});
    $('oMap').onclick = () => { o.hidden = true; home(); };
    $('oAgain').onclick = async () => { o.hidden = true; await home(); start(id); };
    if (nx) $('oNext').onclick = async () => { o.hidden = true; await home(); intro(nx); };
  }

  // ---- start ----
  new MutationObserver(() => { readColors(); Chart.draw(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  window.addEventListener('resize', () => Chart.draw());
  paintMute();
  if (!TW.isLoggedIn || !TW.isLoggedIn()) { TW.requireAuth(); return; }
  home();
})();
