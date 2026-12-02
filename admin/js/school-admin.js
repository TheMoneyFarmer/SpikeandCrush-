'use strict';

// Admin > Chart School (admin/routes/school.js).
(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => Admin.escapeHtml(s == null ? '' : String(s));
  const TITLES = { 1: 'Candles', 2: 'Trend', 3: 'Support & resistance', 4: 'Trendlines & breaks', 5: 'Chart patterns', 6: 'Market structure', 7: 'Supply & demand', 8: 'Fair value gaps', 9: 'Smart money concepts', 10: 'Fibonacci & OTE', 11: 'Full trade plan', 12: 'Breakout trading', 13: 'Mean reversion', 14: 'Momentum', 15: 'Day trading', 16: 'Scalping', 17: 'Swing trading', 18: 'Volatility & sizing', 19: 'Regime & expectancy', 20: 'Expectancy', 21: 'Drawdowns & streaks', 22: 'Sizing & risk of ruin', 23: 'Correlation', 24: 'Backtest traps', 101: 'Beginner boss', 102: 'Intermediate boss', 103: 'Advanced boss', 104: 'Styles boss', 105: 'Quant boss' };
  let sel = null;

  async function load() {
    let data;
    try { data = await Admin.api('/school'); } catch (e) { $('scRows').innerHTML = `<tr><td colspan="9">${esc(e.message)}</td></tr>`; return; }
    $('scBuilt').textContent = `Pools built ${new Date(data.built).toLocaleString()}.`;
    $('scRows').innerHTML = data.levels.map((l) => {
      const s = l.stats; const p = l.players;
      return `<tr data-lvl="${l.id}" class="${sel === l.id ? 'sel' : ''}" tabindex="0"><td>${l.boss ? 'Boss' : l.id}. ${esc(TITLES[l.id] || '')}${l.quant ? ' <span class="sc-chip">quant</span>' : ''}</td><td>${l.mix.length}</td><td>${l.charts || (l.quant ? 'fixed questions' : 'from its tier')}</td><td>${l.removed || ''}</td>
        <td>${s ? `${s.n} / ${Math.round(s.win * 100)}% / <span class="${s.exp < 0 ? 'sc-neg' : 'sc-pos'}">${s.exp > 0 ? '+' : ''}${s.exp}R</span>` : '—'}</td><td>${p.players}</td><td>${p.plays}</td><td>${p.two}</td><td>${p.three}</td></tr>`;
    }).join('');
    $('scRows').querySelectorAll('[data-lvl]').forEach((tr) => { const open = () => showLevel(Number(tr.dataset.lvl)); tr.onclick = open; tr.onkeydown = (e) => { if (e.key === 'Enter') open(); }; });
  }
  async function showLevel(id) {
    sel = id; $('scLevel').hidden = false; $('scTitle').textContent = `${TITLES[id] || id}: charts`;
    document.querySelectorAll('tr[data-lvl]').forEach((tr) => tr.classList.toggle('sel', Number(tr.dataset.lvl) === id));
    const { charts } = await Admin.api(`/school/levels/${id}`);
    $('scCharts').innerHTML = charts.length ? charts.map((c) => `<tr class="${c.removed ? 'sc-removed' : ''}"><td>${esc(c.pool)}</td><td>${esc(c.sym)}</td><td>${esc(c.tf)}</td><td>${esc(c.at.slice(0, 16).replace('T', ' '))}</td>
      <td>${c.q ? esc(c.q.slice(0, 70)) : c.flaw ? `pitch: ${esc(c.flaw)}` : c.dir ? (c.dir > 0 ? 'buy' : 'sell') : ''}</td><td>${esc(c.outcome || '')}</td>
      <td>${c.removed ? `<button class="btn btn-sm" data-restore="${esc(c.id)}">Restore</button>` : `<button class="btn btn-sm" data-remove="${esc(c.id)}">Remove</button>`}</td></tr>`).join('') : '<tr><td colspan="7">This level has no chart pools (quant questions or a boss that draws from its tier).</td></tr>';
    $('scCharts').querySelectorAll('[data-remove]').forEach((b) => { b.onclick = async () => { const reason = prompt('Why remove this chart? (optional)') || ''; try { await Admin.api(`/school/charts/${encodeURIComponent(b.dataset.remove)}/remove`, { method: 'POST', body: { reason } }); showLevel(id); load(); } catch (e) { alert(e.message); } }; });
    $('scCharts').querySelectorAll('[data-restore]').forEach((b) => { b.onclick = async () => { try { await Admin.api(`/school/charts/${encodeURIComponent(b.dataset.restore)}/restore`, { method: 'POST', body: {} }); showLevel(id); load(); } catch (e) { alert(e.message); } }; });
  }
  load();
})();
