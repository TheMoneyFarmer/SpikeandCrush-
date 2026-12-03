'use strict';

// Admin Integrity page (security pass B1.5, B1.6). Flags are worked out from
// the last N days of real matches every time the page loads; decisions
// (reviewed, dismissed, warned) are kept in integrity_flags. Nothing here bans
// or changes a result: banning stays on the player's page, with its reason.

const crypto = require('crypto');
const express = require('express');
const { supabase, isConfigured } = require('../lib/supabaseAdmin');
const { audit } = require('../lib/audit');
const { collusion, botPatterns, KIND_LABELS } = require('../../server/integrity');

const canEdit = (req) => ['super_admin', 'admin', 'moderator'].includes(req.admin && req.admin.role);
// Network and browser are compared as hashes and never sent to the page.
const salt = process.env.ADMIN_SECRET || crypto.randomBytes(16).toString('hex');
const hash = (v) => (v ? crypto.createHash('sha256').update(`${salt}:${v}`).digest('hex').slice(0, 16) : null);
const missingTable = (e) => /integrity_flags|PGRST205|42P01|does not exist|schema cache/i.test(`${e && e.code} ${e && e.message}`);

async function loadWindow(days) {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const { data: rows, error } = await supabase
    .from('match_players')
    .select('match_id, player_id, final_rank, player:players(is_persona), match:matches!inner(mode, created_at, status)')
    .gte('match.created_at', since)
    .limit(20000);
  if (error) throw error;
  const byMatch = new Map();
  for (const r of rows || []) {
    if (!r.player_id || (r.player && r.player.is_persona)) continue;
    const m = byMatch.get(r.match_id) || { id: r.match_id, mode: r.match && r.match.mode, createdAt: r.match && r.match.created_at, players: [] };
    m.players.push({ playerId: r.player_id, rank: Number(r.final_rank) });
    byMatch.set(r.match_id, m);
  }
  const matches = [...byMatch.values()];
  const matchIds = matches.map((m) => m.id);
  const playerIds = [...new Set(matches.flatMap((m) => m.players.map((p) => p.playerId)))];
  const chunks = (xs, n = 300) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
  const cardEvents = [];
  const trades = [];
  for (const ids of chunks(matchIds)) {
    const [{ data: ev }, { data: tr }] = await Promise.all([
      supabase.from('sabotage_events').select('match_id, player_id, target_player_id').in('match_id', ids).limit(20000),
      supabase.from('trades').select('match_id, player_id, opened_at, symbol, direction, lots').in('match_id', ids).limit(50000),
    ]);
    for (const e of ev || []) cardEvents.push({ matchId: e.match_id, attackerId: e.player_id, targetId: e.target_player_id });
    for (const t of tr || []) trades.push({ playerId: t.player_id, matchId: t.match_id, at: Date.parse(t.opened_at), symbol: t.symbol, direction: t.direction, lots: Number(t.lots) });
  }
  const logins = [];
  for (const ids of chunks(playerIds)) {
    const { data } = await supabase.from('login_events').select('player_id, ip, user_agent').in('player_id', ids).gte('created_at', since).limit(20000);
    for (const l of data || []) logins.push({ playerId: l.player_id, network: hash(l.ip), device: l.ip && l.user_agent ? hash(`${l.ip}|${l.user_agent}`) : null });
  }
  const real = new Set(playerIds);
  return { matches, cardEvents: cardEvents.filter((e) => real.has(e.attackerId) && real.has(e.targetId)), trades: trades.filter((t) => real.has(t.playerId)), logins, playerIds };
}

function router() {
  const r = express.Router();

  r.get('/', async (req, res) => {
    if (!isConfigured) return res.status(503).json({ error: 'Supabase not configured' });
    try {
      const days = Math.min(60, Math.max(1, Number(req.query.days) || 14));
      const data = await loadWindow(days);
      const flags = [...collusion(data.matches, data.cardEvents, data.logins), ...botPatterns(data.trades)];
      const ids = [...new Set(flags.flatMap((f) => f.playerIds))];
      const names = {};
      for (let i = 0; i < ids.length; i += 300) {
        const { data: ps } = await supabase.from('players').select('id, username, is_banned').in('id', ids.slice(i, i + 300));
        for (const p of ps || []) names[p.id] = { username: p.username, banned: Boolean(p.is_banned) };
      }
      let saved = {};
      let storage = true;
      const { data: rows, error } = await supabase.from('integrity_flags').select('key, status, note, reviewed_by, reviewed_at, first_seen').in('key', flags.map((f) => f.key).slice(0, 1000));
      if (error) { if (!missingTable(error)) throw error; storage = false; }
      for (const row of rows || []) saved[row.key] = row;
      const { count: openReports } = await supabase.from('player_reports').select('id', { count: 'exact', head: true }).eq('status', 'open');
      const status = String(req.query.status || 'open');
      const out = flags
        .map((f) => ({ ...f, label: KIND_LABELS[f.kind] || f.kind, players: f.playerIds.map((id) => ({ id, ...(names[id] || { username: 'unknown' }) })), review: saved[f.key] || { status: 'open' } }))
        .filter((f) => status === 'all' || f.review.status === status)
        .sort((a, b) => b.score - a.score);
      res.json({ days, matchesScanned: data.matches.length, playersScanned: data.playerIds.length, flags: out, storage, openReports: openReports || 0, canEdit: canEdit(req) });
    } catch (e) {
      console.error('[admin integrity]', e.message);
      res.status(500).json({ error: e.message });
    }
  });

  // review | dismiss | warn. A note is required for dismiss and warn.
  r.post('/action', async (req, res) => {
    if (!canEdit(req)) return res.status(403).json({ error: 'Your role cannot act on integrity flags' });
    const { key, kind, playerIds, action, score, evidence } = req.body || {};
    const note = String((req.body && req.body.note) || '').trim().slice(0, 500);
    const status = { review: 'reviewed', dismiss: 'dismissed', warn: 'warned' }[action];
    if (!status || typeof key !== 'string' || !key || !Array.isArray(playerIds)) return res.status(400).json({ error: 'Bad request' });
    if (action !== 'review' && note.length < 5) return res.status(400).json({ error: 'Add a short note (5+ characters) saying why.' });
    const ids = playerIds.filter((id) => /^[0-9a-f-]{36}$/i.test(id)).slice(0, 10);
    try {
      const { error } = await supabase.from('integrity_flags').upsert({
        key: key.slice(0, 300), kind: String(kind || '').slice(0, 40), player_ids: ids, status, note: note || null,
        score: Number(score) || null, evidence: evidence && typeof evidence === 'object' ? evidence : {},
        reviewed_by: req.admin.email || req.admin.username, reviewed_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      });
      if (error) {
        if (missingTable(error)) return res.status(503).json({ error: 'Run supabase/migrations/20261121120000_integrity_flags.sql to save reviews.' });
        throw error;
      }
      if (action === 'warn') {
        const rows = ids.map((id) => ({ player_id: id, type: 'admin_message', data: { title: 'Fair play notice', message: 'We noticed a pattern in your recent matches that we review for fair play. Please play every match to win, on your own account. Repeated patterns can lead to restrictions.' } }));
        if (rows.length) await supabase.from('notifications').insert(rows);
      }
      await audit(req, `integrity_${action}`, 'integrity_flag', key.slice(0, 300), { kind, players: ids, note });
      res.json({ success: true, status });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  return r;
}

module.exports = router;
