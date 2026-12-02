'use strict';

// Admin: Chart School. Levels with pool sizes, backtests and player numbers,
// every chart in a level's pools, and removing (or restoring) a chart. Pools
// are built automatically (npm run school:build); a removed chart is skipped by
// the game within a minute. Behind requireAdmin; changes are audit logged.

const express = require('express');
const { supabase, isConfigured } = require('../lib/supabaseAdmin');
const { logAdminAction, clientIp } = require('../lib/auth');
const content = require('../../server/school/content');

const ID_RE = /^[A-Za-z0-9:_.-]{3,120}$/;

function router() {
  const r = express.Router();
  const audit = (req, action, id, details) => logAdminAction({ adminUsername: req.admin.username, actionType: action, targetType: 'school_chart', targetId: id, details, ip: clientIp(req) });
  const editor = (req, res, next) => (['super_admin', 'admin'].includes(req.admin.role) || !req.admin.role ? next() : res.status(403).json({ error: 'Read only for your role' }));
  r.use((req, res, next) => (isConfigured ? next() : res.status(503).json({ error: 'Supabase not configured' })));

  async function blockedSet() {
    const { data, error } = await supabase.from('school_chart_blocks').select('chart_id, reason, blocked_by, created_at');
    if (error) throw new Error(/school_chart_blocks/.test(error.message) ? 'Run the Chart School migration first' : error.message);
    return new Map((data || []).map((b) => [b.chart_id, b]));
  }

  r.get('/', async (req, res) => {
    try {
      const P = content.pools(); const blocked = await blockedSet();
      const { data: prog, error } = await supabase.from('school_progress').select('level_id, best_stars, plays').limit(100000);
      if (error) throw error;
      const per = new Map();
      for (const p of prog || []) { const x = per.get(p.level_id) || { players: 0, plays: 0, two: 0, three: 0 }; x.players += 1; x.plays += p.plays || 0; if (p.best_stars >= 2) x.two += 1; if (p.best_stars >= 3) x.three += 1; per.set(p.level_id, x); }
      const levels = content.ORDER.map((id) => {
        const L = P.levels[id]; const pools = L.pools || {};
        const charts = Object.values(pools).reduce((s, a) => s + a.length, 0);
        const removed = Object.values(pools).reduce((s, a) => s + a.filter((c) => blocked.has(c.id)).length, 0);
        return { id, boss: content.BOSSES.has(id), quant: Boolean(L.quant), mix: L.mix.map((m) => m.k), pools: Object.fromEntries(Object.entries(pools).map(([k, a]) => [k, a.length])), charts, removed, stats: L.stats || null, players: per.get(id) || { players: 0, plays: 0, two: 0, three: 0 } };
      });
      res.json({ built: P.built, levels });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  r.get('/levels/:id', async (req, res) => {
    try {
      const L = content.pools().levels[Number(req.params.id)];
      if (!L || !L.pools) return res.json({ charts: [] });
      const blocked = await blockedSet();
      const charts = [];
      for (const [pool, arr] of Object.entries(L.pools)) for (const c of arr) charts.push({ id: c.id, pool, kind: c.kind || pool, sym: c.sym, tf: c.tf, at: new Date(c.at * 1000).toISOString(), dir: c.dir || (c.book && c.book.dir) || null, outcome: c.book ? c.book.how : null, flaw: c.pitch ? c.pitch.flaw || 'good plan' : null, q: c.q || null, removed: blocked.get(c.id) || null });
      res.json({ charts });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  r.post('/charts/:id/remove', editor, async (req, res) => {
    const id = String(req.params.id);
    if (!ID_RE.test(id)) return res.status(400).json({ error: 'Bad chart id' });
    const reason = String((req.body && req.body.reason) || '').slice(0, 300) || null;
    const { error } = await supabase.from('school_chart_blocks').upsert({ chart_id: id, reason, blocked_by: req.admin.email || req.admin.username }, { onConflict: 'chart_id' });
    if (error) return res.status(500).json({ error: error.message });
    await audit(req, 'school_chart_remove', id, { reason });
    res.json({ ok: true, note: 'Players stop getting this chart within a minute.' });
  });

  r.post('/charts/:id/restore', editor, async (req, res) => {
    const id = String(req.params.id);
    if (!ID_RE.test(id)) return res.status(400).json({ error: 'Bad chart id' });
    const { error } = await supabase.from('school_chart_blocks').delete().eq('chart_id', id);
    if (error) return res.status(500).json({ error: error.message });
    await audit(req, 'school_chart_restore', id, {});
    res.json({ ok: true });
  });

  return r;
}

module.exports = router;
