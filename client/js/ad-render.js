'use strict';

// Native ads: one renderer for every ad shape, used by the site
// (js/sponsor-slots.js) and by the admin editor's live preview. Ads are drawn
// like the cards around them (css/ads.css) with one small "Sponsored" line
// under the advertiser's name, the way feed ads are marked.
//
// Formats: card (picture, name, headline, text, button), feature (wide: text
// beside a big picture), row (one list row), byline (name line inside another
// card), chip (match header), tag (spike strip), text.
(function () {
  window.TW = window.TW || {};
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const dark = () => document.documentElement.getAttribute('data-theme') !== 'light';
  const HUES = ['#F5B83D', '#2EE6A6', '#6cb2ff', '#9B7BFF', '#FF8A5B', '#4FD1C5'];
  const hue = (name) => HUES[[...String(name || '')].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % HUES.length];
  const initials = (name) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
  const ARROW = '<svg class="adx-arrow" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
  const DOTS = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';

  function logoSrc(p) { return (dark() && p.sponsor.logoDarkUrl) || p.sponsor.logoUrl || null; }

  function avatar(p, cls = 'adx-av') {
    const src = logoSrc(p);
    return src
      ? `<span class="${cls}"><img src="${esc(src)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer"></span>`
      : `<span class="${cls} adx-av-txt" style="--adx-hue:${hue(p.sponsor.name)}" aria-hidden="true">${esc(initials(p.sponsor.name))}</span>`;
  }

  // The page that showed the ad rides along on /go/ links for click attribution.
  function hrefOf(p, page) {
    const h = String(p.href || '');
    return /^\/go\//.test(h) && page ? `${h}${h.includes('?') ? '&' : '?'}p=${encodeURIComponent(page)}` : h;
  }

  function linkAttrs(p, page, extra = '') {
    const out = p.internal ? '' : ' target="_blank" rel="noopener sponsored"';
    return `href="${esc(hrefOf(p, page))}"${out} data-placement="${esc(p.placementId)}"${extra}`;
  }

  function byline(p, { menu = true } = {}) {
    return `<div class="adx-by">${avatar(p)}<span class="adx-who"><b class="adx-name">${esc(p.sponsor.name)}</b><span class="adx-label">${esc(p.label || 'Sponsored')}</span></span>${menu && !p.internal ? `<button type="button" class="adx-more" data-adx-menu aria-label="Ad options" aria-expanded="false">${DOTS}</button>` : ''}</div>`;
  }

  // One picture, a swipe set (2 to 5) or, with none uploaded, the logo large.
  function media(p, page) {
    const imgs = (p.images || []).filter(Boolean);
    const alt = esc(p.headline || p.sponsor.name);
    let inner;
    if (imgs.length > 1) {
      inner = `<div class="adx-track" tabindex="-1">${imgs.map((src, i) => `<img src="${esc(src)}" alt="${i ? '' : alt}" loading="lazy" decoding="async" referrerpolicy="no-referrer">`).join('')}</div>
        <div class="adx-dots" aria-hidden="true">${imgs.map((_, i) => `<span${i ? '' : ' class="on"'}></span>`).join('')}</div>`;
    } else if (imgs.length === 1) {
      inner = `<img src="${esc(imgs[0])}" alt="${alt}" loading="lazy" decoding="async" referrerpolicy="no-referrer">`;
    } else {
      const src = logoSrc(p);
      inner = `<span class="adx-blank">${src ? `<img src="${esc(src)}" alt="${esc(p.sponsor.name)}" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : `<b style="--adx-hue:${hue(p.sponsor.name)}">${esc(p.sponsor.name)}</b>`}</span>`;
    }
    // The picture is a link too, but out of the tab order (the button is the real stop).
    return `<a class="adx-media${imgs.length > 1 ? ' adx-swipe' : ''}" ${linkAttrs(p, page, ' tabindex="-1" aria-hidden="true"')}>${inner}</a>`;
  }

  function cta(p, page, cls = 'adx-cta') {
    return p.cta ? `<a class="${cls}" ${linkAttrs(p, page)}><span>${esc(p.cta.text)}</span>${ARROW}</a>` : '';
  }

  function html(p, { page = location.pathname } = {}) {
    if (!p || !p.sponsor) return '';
    const f = p.format || 'card';
    const title = p.headline ? `<a class="adx-title" ${linkAttrs(p, page, ' tabindex="-1"')}>${esc(p.headline)}</a>` : '';
    const body = p.body ? `<p class="adx-body">${esc(p.body)}</p>` : '';
    const id = esc(p.placementId);
    switch (f) {
      case 'feature':
        return `<article class="adx adx-feature" data-adx="${id}">
          <div class="adx-copy">${byline(p)}${title}${body}<div class="adx-actions">${cta(p, page, 'adx-cta adx-btn')}</div></div>
          ${media(p, page)}</article>`;
      case 'row': {
        const img = (p.images || [])[0];
        const thumb = img ? `<span class="adx-thumb"><img src="${esc(img)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer"></span>` : avatar(p, 'adx-thumb');
        return `<article class="adx adx-row" data-adx="${id}">${thumb}
          <div class="adx-mid"><div class="adx-line"><b class="adx-name">${esc(p.sponsor.name)}</b><span class="adx-label">${esc(p.label || 'Sponsored')}</span></div>${p.headline ? `<span class="adx-sub">${esc(p.headline)}</span>` : ''}</div>
          ${cta(p, page, 'adx-cta adx-btn adx-btn-sm')}</article>`;
      }
      case 'byline':
        return `<a class="adx adx-byline" ${linkAttrs(p, page)}>${avatar(p, 'adx-av adx-av-sm')}<span class="adx-who"><b class="adx-name">${esc(p.sponsor.name)}</b><span class="adx-label">${esc(p.label || 'Sponsored')}</span></span></a>`;
      case 'chip': {
        const src = logoSrc(p);
        return `<a class="adx adx-chip" ${linkAttrs(p, page)}>${src ? `<img src="${esc(src)}" alt="${esc(p.sponsor.name)}" loading="lazy" referrerpolicy="no-referrer">` : `<b>${esc(p.sponsor.name)}</b>`}<span class="adx-label">${esc(p.label || 'Sponsored')}</span></a>`;
      }
      case 'tag':
        return `<a class="adx adx-tag" ${linkAttrs(p, page)}>Spike alerts by <b>${esc(p.sponsor.name)}</b><span class="adx-label">${esc(p.label || 'Sponsored')}</span></a>`;
      case 'text':
        return '';
      default: // card
        return `<article class="adx adx-card" data-adx="${id}">
          ${media(p, page)}${byline(p)}
          ${cta(p, page, 'adx-cta adx-bar')}
          <div class="adx-text">${title}${body}</div>
          ${cta(p, page, 'adx-cta adx-btn adx-card-btn')}</article>`;
    }
  }

  // ---- behaviour: swipe dots, the "..." menu, hidden ads ----
  const HIDE_KEY = 'sc_ads_hidden';
  function hiddenIds() {
    try { const v = JSON.parse(localStorage.getItem(HIDE_KEY) || '{}'); return v && typeof v === 'object' ? v : {}; } catch (e) { return {}; }
  }
  // "Hide this ad" lasts 30 days on this browser.
  function isHidden(id) { const at = hiddenIds()[id]; return Boolean(at && Date.now() - at < 30 * 86400000); }
  function hide(id) {
    const v = hiddenIds();
    v[id] = Date.now();
    for (const k of Object.keys(v)) if (Date.now() - v[k] > 30 * 86400000) delete v[k];
    try { localStorage.setItem(HIDE_KEY, JSON.stringify(v)); } catch (e) { /* private mode: hidden for this page only */ }
  }

  function closeMenus() { document.querySelectorAll('.adx-pop').forEach((m) => { m.previousElementSibling?.setAttribute('aria-expanded', 'false'); m.remove(); }); }

  function wire(root, { onHide } = {}) {
    root.querySelectorAll('.adx-swipe').forEach((m) => {
      const track = m.querySelector('.adx-track');
      const dots = [...m.querySelectorAll('.adx-dots span')];
      if (!track || track.dataset.wired) return;
      track.dataset.wired = '1';
      track.addEventListener('scroll', () => {
        const i = Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
        dots.forEach((d, k) => d.classList.toggle('on', k === i));
      }, { passive: true });
    });
    root.querySelectorAll('[data-adx-menu]').forEach((btn) => {
      if (btn.dataset.wired) return;
      btn.dataset.wired = '1';
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const open = btn.getAttribute('aria-expanded') === 'true';
        closeMenus();
        if (open) return;
        const ad = btn.closest('[data-adx]');
        const pop = document.createElement('div');
        pop.className = 'adx-pop';
        pop.setAttribute('role', 'menu');
        pop.innerHTML = '<button type="button" role="menuitem" data-adx-hide>Hide this ad</button><a role="menuitem" href="/sponsor">Advertise on Spike &amp; Crush</a>';
        btn.after(pop);
        btn.setAttribute('aria-expanded', 'true');
        pop.querySelector('[data-adx-hide]').addEventListener('click', () => {
          hide(ad.dataset.adx);
          closeMenus();
          if (onHide) onHide(ad.dataset.adx, ad); else ad.remove();
        });
        pop.querySelector('button').focus();
      });
    });
  }
  document.addEventListener('click', (e) => { if (!e.target.closest('.adx-pop')) closeMenus(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenus(); });

  window.TW.AdRender = { html, wire, isHidden, hide };
})();
