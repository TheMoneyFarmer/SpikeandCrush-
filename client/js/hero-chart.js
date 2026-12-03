'use strict';
// Bull vs Bear key art behind a hero band (lobby featured competition).
// Green (bulls) and red (bears) fields push against each other; the glowing
// seam between them swings like a price, with energy streaks flowing into it.
// Usage: <section data-hero-chart> ... </section>. Decorative only
// (aria-hidden). One canvas, about 30 frames a second, paused while the tab
// is hidden or the band is off screen, and a single still frame for reduced
// motion.
(function () {
  const REDUCED = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const BULL = '31,211,138';
  const BEAR = '255,61,92';
  const FRAME_MS = 33;

  function mount(host) {
    if (host.querySelector('.hero-chart')) return;
    const canvas = document.createElement('canvas');
    canvas.className = 'hero-chart';
    canvas.setAttribute('aria-hidden', 'true');
    host.prepend(canvas);
    const ctx = canvas.getContext('2d');
    const labelFont = `700 13px ${getComputedStyle(host).fontFamily || 'system-ui, sans-serif'}`;

    let seed = 2024;
    const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    const streaks = [];
    for (let i = 0; i < 70; i++) streaks.push({ bull: i % 2 === 0, y: rand(), d: rand(), v: 0.25 + rand() * 0.45 });

    let W = 0, H = 0;
    function size() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = canvas.clientWidth; H = canvas.clientHeight;
      canvas.width = Math.max(1, W * dpr); canvas.height = Math.max(1, H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function draw(t, dt) {
      if (!W || !H) return;
      // the seam: where bulls and bears meet, drifting like a price
      // (further right on narrow screens, where the band sits behind the text)
      const narrow = W < 600;
      const sx = W * ((narrow ? 0.74 : 0.58) + (narrow ? 0.05 : 0.07) * Math.sin(t * 0.8) + 0.03 * Math.sin(t * 2.6));

      ctx.clearRect(0, 0, W, H);
      let g = ctx.createLinearGradient(0, 0, sx, 0);
      g.addColorStop(0, 'rgba(6,18,14,0)'); g.addColorStop(0.35, 'rgba(8,40,30,.55)'); g.addColorStop(1, `rgba(${BULL},.42)`);
      ctx.fillStyle = g; ctx.fillRect(0, 0, sx, H);
      g = ctx.createLinearGradient(sx, 0, W, 0);
      g.addColorStop(0, `rgba(${BEAR},.42)`); g.addColorStop(1, 'rgba(40,8,14,.75)');
      ctx.fillStyle = g; ctx.fillRect(sx, 0, W - sx, H);

      // energy streaks flowing into the seam from both sides
      for (const s of streaks) {
        s.d += s.v * dt;
        if (s.d > 1) { s.d = 0; s.y = rand(); }
        const a = 0.12 + 0.6 * s.d, len = 6 + 34 * s.d, y = s.y * H;
        if (s.bull) { const x = sx - W * 0.42 * (1 - s.d); ctx.fillStyle = `rgba(${BULL},${a})`; ctx.fillRect(x - len, y, len, 2); }
        else { const x = sx + (W - sx) * (1 - s.d); ctx.fillStyle = `rgba(${BEAR},${a})`; ctx.fillRect(x, y, len, 2); }
      }

      // the seam itself: a wide soft glow under a crisp crackling line
      ctx.beginPath();
      for (let y = 0; y <= H; y += 6) {
        const x = sx + Math.sin(y * 0.15 + t * 18) * 3 + Math.sin(y * 0.045 - t * 7) * 6;
        if (y) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      }
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(255,255,255,.10)'; ctx.lineWidth = 18; ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,.22)'; ctx.lineWidth = 7; ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,.92)'; ctx.lineWidth = 2; ctx.stroke();

      if (narrow) return; // no room for labels beside the text on phones
      ctx.font = labelFont;
      ctx.textAlign = 'right'; ctx.fillStyle = `rgba(${BULL},.95)`; ctx.fillText('BULLS ▶', sx - 18, 30);
      ctx.textAlign = 'left'; ctx.fillStyle = `rgba(${BEAR},.95)`; ctx.fillText('◀ BEARS', sx + 18, 30);
    }

    size();
    // settle the streaks so the first frame already looks alive
    for (let i = 0; i < 40; i++) draw(4 + i * 0.03, 0.03);
    window.addEventListener('resize', () => { size(); draw(performance.now() / 1000, 0); });
    if (REDUCED) return;

    let onScreen = true, raf = 0, last = performance.now(), acc = 0;
    const loop = (now) => {
      raf = 0;
      if (document.hidden || !onScreen) return;
      const dt = Math.min(0.1, (now - last) / 1000); last = now; acc += dt * 1000;
      if (acc >= FRAME_MS) { draw(now / 1000, acc / 1000); acc = 0; }
      raf = requestAnimationFrame(loop);
    };
    const start = () => { if (!raf && !document.hidden && onScreen) { last = performance.now(); raf = requestAnimationFrame(loop); } };
    if ('IntersectionObserver' in window) new IntersectionObserver((es) => { onScreen = es[0].isIntersecting; start(); }).observe(host);
    document.addEventListener('visibilitychange', start);
    start();
  }

  function init() { document.querySelectorAll('[data-hero-chart]').forEach(mount); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  window.TW = window.TW || {};
  window.TW.heroChart = mount;
})();
