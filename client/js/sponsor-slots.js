'use strict';

// Sponsor slots on the page: any element with data-slot="<slot>" (and an
// optional data-target) gets the placement the server chose, or collapses to
// nothing. The server decides what shows; this file only renders it, labels
// it (js/ad-render.js draws every ad shape), and reports an impression once the slot
// has been at least half visible for a full second. Clicks go through /go/:id.
//
// Never placed over the chart, price scale, order ticket, Modify panel, card
// tray, target picker, support chat, sign-up or payment flows, or legal pages.
(function () {
  window.TW = window.TW || {};
  const cache = new Map(); // "slot:target" -> payload list
  const seenQueue = new Set();
  // Once per visit (browser session) per placement, not once per page view.
  const counted = {
    has(id) { try { return sessionStorage.getItem(`sc_seen_${id}`) === '1'; } catch (e) { return false; } },
    add(id) { try { sessionStorage.setItem(`sc_seen_${id}`, '1'); } catch (e) { /* private mode: page-view dedupe only */ } },
  };
  let flushTimer = null;
  const keyOf = (el) => `${el.dataset.slot}:${el.dataset.target || ''}`;
  // Admin preview: the signed token from the link is kept for this browser tab,
  // so it follows the admin from the lobby into a match and its result screen.
  // The server checks the token's signature and 30-minute expiry on every use.
  const preview = (() => {
    let p = new URLSearchParams(location.search).get('sp_preview');
    try {
      if (p) sessionStorage.setItem('sp_preview', p);
      else p = sessionStorage.getItem('sp_preview');
      const exp = Number(String(p || '').split('.')[1]);
      if (p && exp && exp < Date.now()) { sessionStorage.removeItem('sp_preview'); p = null; }
    } catch (e) { /* storage blocked: preview lasts for this page only */ }
    return p;
  })();
  if (preview) {
    const showBadge = () => {
      if (document.getElementById('spPreviewBadge')) return;
      const b = document.createElement('div');
      b.id = 'spPreviewBadge';
      b.setAttribute('role', 'status');
      b.style.cssText = 'position:fixed;left:calc(12px + env(safe-area-inset-left,0px));bottom:calc(12px + env(safe-area-inset-bottom,0px));z-index:2147483000;display:flex;gap:10px;align-items:center;padding:8px 12px;border-radius:10px;background:#f5b83d;color:#14213d;font:600 13px Inter,system-ui,sans-serif;box-shadow:0 6px 18px rgba(0,0,0,.35)';
      b.innerHTML = 'Sponsor preview <button type="button" style="font:inherit;background:#14213d;color:#fff;border:0;border-radius:6px;padding:4px 8px;cursor:pointer">End preview</button>';
      b.querySelector('button').addEventListener('click', () => {
        try { sessionStorage.removeItem('sp_preview'); } catch (e) { /* ignore */ }
        const u = new URL(location.href); u.searchParams.delete('sp_preview'); location.replace(u.toString());
      });
      document.body.appendChild(b);
    };
    if (document.body) showBadge(); else addEventListener('DOMContentLoaded', showBadge);
  }
  // Per-player daily cap (set per ad in the admin): impressions counted on
  // this browser today. Over the cap, the ad steps aside for the day.
  const capKey = (id) => `sc_adcap_${new Date().toISOString().slice(0, 10)}_${id}`;
  const shownToday = (id) => { try { return Number(localStorage.getItem(capKey(id))) || 0; } catch (e) { return 0; } };
  const countShown = (id) => { try { localStorage.setItem(capKey(id), String(shownToday(id) + 1)); } catch (e) { /* private mode: no cap */ } };
  const R = () => TW.AdRender;
  const usable = (p) => !(R() && R().isHidden(p.placementId)) && !(p.freqCap && shownToday(p.placementId) >= p.freqCap && !preview);

  // An ad spot can sit inside a host element (a table row, a grid cell)
  // marked data-ad-host: the host hides with the spot, so no gap is left.
  function setHidden(el, hidden) {
    el.hidden = hidden;
    const host = el.closest('[data-ad-host]');
    if (host && host !== el) host.hidden = hidden;
  }

  function paint(el, all) {
    const list = (all || []).filter(usable);
    if (!list.length || !R()) {
      setHidden(el, true); // collapses: no gap where there is no ad
      el.innerHTML = '';
      return;
    }
    const multi = el.dataset.slot === 'lobby_strip';
    const shown = multi ? list : list.slice(0, 1);
    const one = (p) => R().html(p, { page: location.pathname });
    // The lobby feed: one ad shows as the wide feature card, 2 or more as cards
    // side by side (3 to a row).
    if (multi && shown.length === 1) el.innerHTML = one({ ...shown[0], format: 'feature' });
    else el.innerHTML = multi ? `<div class="adx-feed" style="--adx-cols:${Math.min(3, shown.length)}">${shown.map(one).join('')}</div>` : one(shown[0]);
    if (!el.innerHTML.trim()) { setHidden(el, true); return; }
    setHidden(el, false);
    el.dataset.placements = shown.map((p) => p.placementId).join(',');
    R().wire(el, {
      onHide: (id) => {
        const k = keyOf(el);
        cache.set(k, (cache.get(k) || []).filter((p) => p.placementId !== id));
        paint(el, cache.get(k));
        if (el.hidden && el.dataset.slot === 'lobby_strip') el.dispatchEvent(new CustomEvent('adx:empty', { bubbles: true }));
      },
    });
    observe(el);
  }

  // ---- impressions: half visible for one second ----
  const timers = new WeakMap();
  const io = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (e.isIntersecting && e.intersectionRatio >= 0.5) {
        if (timers.has(e.target)) continue;
        timers.set(e.target, setTimeout(() => { timers.delete(e.target); queueSeen(e.target); }, 1000));
      } else if (timers.has(e.target)) {
        clearTimeout(timers.get(e.target));
        timers.delete(e.target);
      }
    }
  }, { threshold: [0, 0.5, 1] }) : null;

  function observe(el) {
    if (io && !preview) io.observe(el);
  }
  function queueSeen(el) {
    for (const id of String(el.dataset.placements || '').split(',').filter(Boolean)) {
      if (counted.has(id)) continue; // once per visit; the server also dedupes per viewer for 30 minutes
      counted.add(id);
      if (!/^listing-/.test(id)) countShown(id);
      seenQueue.add(id);
    }
    if (!flushTimer) flushTimer = setTimeout(flushSeen, 4000);
  }
  function flushSeen(beacon) {
    clearTimeout(flushTimer);
    flushTimer = null;
    if (!seenQueue.size) return;
    const body = JSON.stringify({ ids: [...seenQueue].slice(0, 20), page: location.pathname });
    seenQueue.clear();
    const headers = { 'Content-Type': 'application/json' };
    const token = window.TW && TW.getToken ? TW.getToken() : null;
    if (token) headers.Authorization = `Bearer ${token}`;
    if (beacon && navigator.sendBeacon) navigator.sendBeacon('/api/slots/seen', new Blob([body], { type: 'application/json' }));
    else fetch('/api/slots/seen', { method: 'POST', headers, body, keepalive: true }).catch(() => {});
  }
  addEventListener('pagehide', () => flushSeen(true));

  // ---- fetching ----
  async function load(els) {
    const wants = [...new Set(els.map(keyOf))].filter((k) => !cache.has(k));
    if (wants.length) {
      try {
        const q = new URLSearchParams({ want: wants.join(',') });
        if (preview) q.set('preview', preview);
        const res = await fetch(`/api/slots?${q}`);
        const d = res.ok ? await res.json() : { slots: {} };
        for (const k of wants) cache.set(k, (d.slots || {})[k] || []);
      } catch (e) {
        for (const k of wants) cache.set(k, []);
      }
    }
    els.forEach((el) => paint(el, cache.get(keyOf(el))));
  }

  function scan(root = document) {
    const els = [...root.querySelectorAll('[data-slot]')];
    if (els.length) return load(els);
    return Promise.resolve();
  }

  // Fill one element now from what is already loaded (for UI that re-renders,
  // like the spike strip), or fetch it if this slot/target is new.
  function renderInto(el) {
    const k = keyOf(el);
    if (cache.has(k)) paint(el, cache.get(k));
    else load([el]);
  }

  // The first sponsor already loaded for a slot (the result screen and share
  // image use it without another request).
  function current(slot, target = '') {
    const list = cache.get(`${slot}:${target}`);
    return list && list[0] ? list[0] : null;
  }

  TW.SponsorSlots = { scan, renderInto, current, load: (slot, target = '') => load([Object.assign(document.createElement('div'), { dataset: { slot, target } })]).then(() => current(slot, target)) };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => scan());
  else scan();
})();
