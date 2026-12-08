'use strict';

// Sponsors: one renderer for every sponsor spot, used by the site
// (js/sponsor-slots.js) and by the admin editor's live preview (css/ads.css).
// Every sponsor is marked "Sponsored by". Paid sponsorships: players cannot
// hide them and get no controls.
//
// One sponsor:  feature (banner: logo panel, words, one button), chip (match
//               header), tag (spike alert), text (emails, drawn server side).
// All sponsors: ribbon (moving logo cards), slim (one line of logo chips),
//               still (logos pop in and stop), stack ("A + 9 more" that opens
//               the list). Every logo carries the sponsor's offer (or tier)
//               and its own button; the logo and the button both open the
//               sponsor's link.
(function () {
  window.TW = window.TW || {};
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const dark = () => document.documentElement.getAttribute('data-theme') !== 'light';
  const HUES = ['#F5B83D', '#2EE6A6', '#6cb2ff', '#9B7BFF', '#FF8A5B', '#4FD1C5'];
  const hue = (name) => HUES[[...String(name || '')].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % HUES.length];
  const initials = (name) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
  const ARROW = '<svg class="adx-arrow" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
  const TAG = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.5"/></svg>';
  const TIERS = { platinum: 'Platinum', gold: 'Gold', silver: 'Silver', partner: 'Partner', bronze: 'Bronze' };
  const by = (p) => `${esc(p.label || 'Sponsored')} by`;

  function logoSrc(p) { return (dark() && p.sponsor.logoDarkUrl) || p.sponsor.logoUrl || null; }

  function avatar(p, cls = 'adx-av') {
    const src = logoSrc(p);
    return src
      ? `<span class="${cls}"><img src="${esc(src)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer"></span>`
      : `<span class="${cls} adx-av-txt" style="--adx-hue:${hue(p.sponsor.name)}" aria-hidden="true">${esc(initials(p.sponsor.name))}</span>`;
  }

  // The page that showed the sponsor rides along on /go/ links for click attribution.
  function hrefOf(p, page) {
    const h = String(p.href || '');
    return /^\/go\//.test(h) && page ? `${h}${h.includes('?') ? '&' : '?'}p=${encodeURIComponent(page)}` : h;
  }

  function linkAttrs(p, page, extra = '') {
    const out = p.internal ? '' : ' target="_blank" rel="noopener sponsored"';
    return `href="${esc(hrefOf(p, page))}"${out} data-placement="${esc(p.placementId)}"${extra}`;
  }

  function cta(p, page, cls = 'adx-cta') {
    return p.cta ? `<a class="${cls}" ${linkAttrs(p, page)}><span>${esc(p.cta.text)}</span>${ARROW}</a>` : '';
  }

  // Under the name: the sponsor's offer, or its tier when there is none.
  function sub(p) {
    if (p.offer) return `<span class="adx-offer">${TAG}${esc(p.offer)}</span>`;
    const t = TIERS[String(p.tier || '').toLowerCase()];
    return t ? `<span class="adx-tier">${t}</span>` : '';
  }

  // ---- one sponsor ----
  function html(p, { page = location.pathname } = {}) {
    if (!p || !p.sponsor) return '';
    const id = esc(p.placementId);
    switch (p.format) {
      case 'chip': {
        const src = logoSrc(p);
        return `<a class="adx adx-chip" ${linkAttrs(p, page)}><span class="adx-label">${by(p)}</span>${src ? `<img src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}<b>${esc(p.sponsor.name)}</b></a>`;
      }
      case 'tag':
        return `<a class="adx adx-tag" ${linkAttrs(p, page)}>Spike alerts · <span class="adx-label">${by(p)}</span> <b>${esc(p.sponsor.name)}</b></a>`;
      case 'text':
        return '';
      default: {
        // The banner: the logo panel (logo in a ring on a blurred copy of
        // itself over a chart grid), "Sponsored by" + name, the offer, the
        // words, one button. Missing words draw nothing, so it stays short.
        const logo = logoSrc(p);
        const words = `${p.headline ? `<a class="adx-hl" ${linkAttrs(p, page, ' tabindex="-1"')}>${esc(p.headline)}</a>` : ''}${p.body ? `<span class="adx-bd">${esc(p.body)}</span>` : ''}`;
        const panel = `<a class="adx-media adx-brand" style="--adx-hue:${hue(p.sponsor.name)}" ${linkAttrs(p, page, ' tabindex="-1" aria-hidden="true"')}>
            ${logo ? `<img class="adx-brand-bg" src="${esc(logo)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : ''}
            <span class="adx-brand-grid"></span>${avatar(p, 'adx-av adx-brand-av')}</a>`;
        return `<article class="adx adx-banner${p.headline || p.body ? '' : ' adx-short'}" data-adx="${id}">
          ${logo ? `<img class="adx-glow" src="${esc(logo)}" alt="" aria-hidden="true" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : ''}
          ${panel}
          <div class="adx-in"><div class="adx-txt"><div class="adx-by"><span class="adx-who"><span class="adx-label">${by(p)}</span><b class="adx-name">${esc(p.sponsor.name)}</b>${p.offer ? sub(p) : ''}</span></div>${words}</div>
          ${cta(p, page, 'adx-cta adx-btn')}</div></article>`;
      }
    }
  }

  // ---- all sponsors of a spot ----
  function ribbonItem(p, page, slim) {
    const who = slim
      ? `<a class="adx-who-link" ${linkAttrs(p, page)}>${avatar(p, 'adx-av adx-av-xs')}<b class="adx-name">${esc(p.sponsor.name)}</b>${p.offer ? `<span class="adx-offer adx-offer-sm">${esc(p.offer)}</span>` : ''}</a>`
      : `<a class="adx-who-link" ${linkAttrs(p, page)}>${avatar(p, 'adx-av adx-av-sm adx-ring')}<span class="adx-rc-txt"><b class="adx-name">${esc(p.sponsor.name)}</b>${sub(p)}</span></a>`;
    return `<div class="${slim ? 'adx-sc' : 'adx-rc'}" data-adx="${esc(p.placementId)}">${who}${cta(p, page, 'adx-mcta')}</div>`;
  }

  function many(list, format, { page = location.pathname } = {}) {
    const ps = (list || []).filter((p) => p && p.sponsor);
    if (!ps.length) return '';
    const label = `<span class="adx-label">${by(ps[0])}</span>`;
    switch (format) {
      case 'slim':
        return `<section class="adx adx-ribbon adx-slim" aria-label="Sponsors">${label}<div class="adx-rtrack"><div class="adx-rrow">${ps.map((p) => ribbonItem(p, page, true)).join('')}</div></div></section>`;
      case 'still': {
        const shown = ps.slice(0, 6);
        return `<section class="adx adx-still" aria-label="Sponsors">${label}<div class="adx-still-row">${shown.map((p, i) => `<a class="adx-still-logo" ${linkAttrs(p, page, ` title="${esc(p.sponsor.name)}" style="animation-delay:${150 + i * 220}ms"`)}>${avatar(p, 'adx-av adx-ring')}<span class="adx-sr">${esc(p.sponsor.name)}</span></a>`).join('')}${ps.length > 6 ? `<span class="adx-more-n">+${ps.length - 6}</span>` : ''}</div></section>`;
      }
      case 'stack': {
        const names = ps.length === 1 ? esc(ps[0].sponsor.name) : `${esc(ps[0].sponsor.name)} + ${ps.length - 1} more`;
        const logos = `<span class="adx-stack">${ps.slice(0, 4).map((p) => avatar(p, 'adx-av adx-av-xs')).join('')}${ps.length > 4 ? `<span class="adx-more-n adx-more-xs">+${ps.length - 4}</span>` : ''}</span>`;
        const who = `<span class="adx-who"><span class="adx-label">${by(ps[0])}</span><b class="adx-name">${names}</b></span>`;
        if (ps.length === 1) {
          const p = ps[0];
          return `<div class="adx adx-stackbox"><div class="adx-sc adx-sc-one">${`<a class="adx-who-link" ${linkAttrs(p, page)}>${avatar(p, 'adx-av adx-av-sm adx-ring')}<span class="adx-who"><span class="adx-label">${by(p)}</span><b class="adx-name">${esc(p.sponsor.name)}</b>${p.offer ? `<span class="adx-offer adx-offer-sm">${esc(p.offer)}</span>` : ''}</span></a>`}${cta(p, page, 'adx-mcta')}</div></div>`;
        }
        return `<div class="adx adx-stackbox"><button type="button" class="adx-stack-btn" aria-expanded="false">${logos}${who}</button><div class="adx-stack-list" hidden>${ps.map((p) => ribbonItem(p, page, true)).join('')}</div></div>`;
      }
      default: // ribbon
        return `<section class="adx adx-ribbon" aria-label="Sponsors">${label}<div class="adx-rtrack"><div class="adx-rrow">${ps.map((p) => ribbonItem(p, page, false)).join('')}</div></div></section>`;
    }
  }

  // ---- behaviour: ribbons move only when they don't fit; the stack opens ----
  const reduced = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ro = 'ResizeObserver' in window ? new ResizeObserver((entries) => entries.forEach((e) => fit(e.target))) : null;

  function fit(rib) {
    const track = rib.querySelector('.adx-rtrack');
    const row = rib.querySelector('.adx-rrow');
    if (!track || !row) return;
    row.querySelectorAll('[data-adx-copy]').forEach((n) => n.remove());
    rib.classList.remove('adx-moving');
    if (reduced() || row.scrollWidth <= track.clientWidth + 1) return; // all fit: still and centred
    const items = [...row.children];
    // A second copy makes the loop seamless; it is out of the tab order and hidden from screen readers.
    items.forEach((n) => {
      const c = n.cloneNode(true);
      c.setAttribute('data-adx-copy', '');
      c.setAttribute('aria-hidden', 'true');
      c.querySelectorAll('a').forEach((a) => a.setAttribute('tabindex', '-1'));
      row.appendChild(c);
    });
    rib.style.setProperty('--adx-dur', `${Math.max(20, Math.round(row.scrollWidth / 2 / 40))}s`); // about 40 px a second
    rib.classList.add('adx-moving');
  }

  function wire(root) {
    root.querySelectorAll('.adx-ribbon').forEach((rib) => {
      if (rib.dataset.wired) return;
      rib.dataset.wired = '1';
      requestAnimationFrame(() => fit(rib));
      if (ro) ro.observe(rib);
    });
    root.querySelectorAll('.adx-stack-btn').forEach((btn) => {
      if (btn.dataset.wired) return;
      btn.dataset.wired = '1';
      btn.addEventListener('click', () => {
        const list = btn.nextElementSibling;
        list.hidden = !list.hidden;
        btn.setAttribute('aria-expanded', String(!list.hidden));
      });
    });
  }

  window.TW.AdRender = { html, many, wire, MULTI: ['ribbon', 'slim', 'still', 'stack'] };
})();
