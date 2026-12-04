'use strict';

window.TW = window.TW || {};

// The Modify window for an open position, like MT5's: set or remove the stop
// loss and take profit by price, move the stop to breakeven, close part of the
// position by volume, or close it all. Shared by the match screen (game.js)
// and long-form competitions (competition-play.js); each passes its own calls.
//
// TW.ModifyPosition.open({
//   position: () => current position { id, symbol, direction, lots, entryPrice, stopLoss, takeProfit },
//   quote: () => { bid, ask } | null,
//   sizeLabel: (lots) => '0.5 lots',
//   modify: async (stopLoss, takeProfit) => ({ success, error }),
//   closePartial: async (percentage) => ({ success, error }) | null when not offered,
//   closeAll: async () => ({ success, error }),
// })
TW.ModifyPosition = (function () {
  let current = null;

  function decimalsOf(v) {
    const s = String(v);
    return s.includes('.') ? s.split('.')[1].length : 0;
  }

  function open(opts) {
    if (current) current.close();
    const pos0 = opts.position();
    if (!pos0) return;
    const esc = (s) => (TW.escapeHtml ? TW.escapeHtml(String(s)) : String(s));
    const dec = () => {
      const q = opts.quote();
      const p = opts.position() || pos0;
      return Math.max(decimalsOf(p.entryPrice), q ? Math.max(decimalsOf(q.bid), decimalsOf(q.ask)) : 0);
    };

    const overlay = document.createElement('div');
    overlay.className = 'modify-modal-overlay';
    overlay.innerHTML = `
      <div class="modify-modal-card" role="dialog" aria-modal="true" aria-labelledby="modTitle">
        <h3 id="modTitle">Modify position</h3>
        <div class="modify-modal-sub" data-sub></div>
        <div class="mod-quote mono" data-quote></div>

        <div class="modify-modal-section">
          <div class="mod-levels">
            <label class="mod-field"><span>Stop loss</span><input type="number" step="any" inputmode="decimal" data-sl placeholder="off" /></label>
            <label class="mod-field"><span>Take profit</span><input type="number" step="any" inputmode="decimal" data-tp placeholder="off" /></label>
          </div>
          <div class="mod-hint" data-hint></div>
          <div class="mod-row">
            <button type="button" class="btn" data-breakeven>Breakeven</button>
            <button type="button" class="btn btn-primary" data-modify>Modify</button>
          </div>
        </div>

        <div class="modify-modal-section" data-partial-wrap>
          <label>Close part of the position</label>
          <div class="modify-slider-row">
            <input type="range" min="5" max="95" step="5" value="50" data-pct-slider aria-label="Share to close" />
            <span class="modify-pct-value" data-pct-value>50%</span>
          </div>
          <div class="modify-pct-chips">
            <button type="button" data-pct-chip="25">25%</button>
            <button type="button" data-pct-chip="50" class="active">50%</button>
            <button type="button" data-pct-chip="75">75%</button>
          </div>
          <button type="button" class="btn mod-wide" data-partial></button>
        </div>

        <div class="mod-error" data-error role="alert"></div>
        <div class="modify-modal-actions">
          <button type="button" class="btn" data-cancel>Cancel</button>
          <button type="button" class="btn btn-sell" data-close-all>Close position</button>
        </div>
      </div>`;

    const $ = (sel) => overlay.querySelector(sel);
    const slIn = $('[data-sl]');
    const tpIn = $('[data-tp]');
    slIn.value = pos0.stopLoss ?? '';
    tpIn.value = pos0.takeProfit ?? '';
    if (!opts.closePartial) $('[data-partial-wrap]').remove();

    const showError = (msg) => {
      $('[data-error]').textContent = msg || '';
    };
    const pct = () => Number($('[data-pct-slider]') ? $('[data-pct-slider]').value : 50);

    function refresh() {
      const p = opts.position();
      if (!p) {
        close();
        return;
      }
      const q = opts.quote();
      const buy = p.direction === 'BUY';
      $('[data-sub]').textContent = `${p.direction} ${opts.sizeLabel(p.lots)} ${p.symbol} @ ${p.entryPrice}`;
      $('[data-quote]').innerHTML = q ? `Bid <b>${esc(q.bid)}</b> · Ask <b>${esc(q.ask)}</b>` : '';
      $('[data-hint]').textContent = q
        ? `${buy ? 'A BUY closes on the Bid' : 'A SELL closes on the Ask'}: SL ${buy ? 'below' : 'above'} ${buy ? q.bid : q.ask}, TP ${buy ? 'above' : 'below'} it. Empty = off.`
        : 'Empty = off.';
      const close = q ? (buy ? q.bid : q.ask) : null;
      const inProfit = close !== null && (buy ? close > p.entryPrice : close < p.entryPrice);
      const be = $('[data-breakeven]');
      be.disabled = !inProfit;
      be.title = inProfit ? `Stop loss to ${p.entryPrice}` : 'Available once the position is in profit';
      const part = $('[data-partial]');
      const partSize = opts.partialSize || ((lots, share) => Math.round(lots * share) / 100);
      if (part) part.textContent = `Close ${opts.sizeLabel(partSize(p.lots, pct()))} of ${opts.sizeLabel(p.lots)}`;
    }

    async function run(btn, fn) {
      showError('');
      btn.disabled = true;
      try {
        const r = await fn();
        if (r && r.success === false) {
          showError(r.error || 'Could not do that');
          return false;
        }
        return true;
      } catch (e) {
        showError(e.message || 'Could not do that');
        return false;
      } finally {
        btn.disabled = false;
        refresh();
      }
    }

    const num = (v) => (v === '' ? null : Number(Number(v).toFixed(dec())));

    $('[data-modify]').addEventListener('click', async (e) => {
      const ok = await run(e.currentTarget, () => opts.modify(num(slIn.value), num(tpIn.value)));
      if (ok) {
        if (TW.toast) TW.toast('Position modified', 'info');
        close();
      }
    });
    $('[data-breakeven]').addEventListener('click', async (e) => {
      const p = opts.position();
      if (!p) return;
      slIn.value = p.entryPrice;
      const ok = await run(e.currentTarget, () => opts.modify(p.entryPrice, num(tpIn.value)));
      if (ok) {
        if (TW.toast) TW.toast('Stop loss moved to breakeven', 'info');
        close();
      }
    });
    if (opts.closePartial) {
      const slider = $('[data-pct-slider]');
      const chips = overlay.querySelectorAll('[data-pct-chip]');
      const setPct = (v) => {
        slider.value = v;
        $('[data-pct-value]').textContent = `${v}%`;
        chips.forEach((c) => c.classList.toggle('active', Number(c.dataset.pctChip) === Number(v)));
        refresh();
      };
      slider.addEventListener('input', () => setPct(slider.value));
      chips.forEach((c) => c.addEventListener('click', () => setPct(c.dataset.pctChip)));
      $('[data-partial]').addEventListener('click', async (e) => {
        const share = pct();
        const ok = await run(e.currentTarget, () => opts.closePartial(share));
        if (ok) {
          if (TW.toast) TW.toast(`Closed ${share}% of the position`, 'info');
          close();
        }
      });
    }
    $('[data-close-all]').addEventListener('click', async (e) => {
      const ok = await run(e.currentTarget, () => opts.closeAll());
      if (ok) close();
    });
    $('[data-cancel]').addEventListener('click', () => close());
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) close();
    });
    const onKey = (e) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('keydown', onKey);
    const timer = setInterval(refresh, 300);

    function close() {
      clearInterval(timer);
      document.removeEventListener('keydown', onKey);
      overlay.remove();
      if (current && current.overlay === overlay) current = null;
    }

    document.body.appendChild(overlay);
    refresh();
    setTimeout(() => slIn.focus(), 0);
    current = { overlay, close };
  }

  return { open, close: () => current && current.close() };
})();
