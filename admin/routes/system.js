'use strict';

const express = require('express');
const os = require('os');
const { supabase, isConfigured } = require('../lib/supabaseAdmin');
const internal = require('../lib/internalGameServer');


const REAL_TABLES = [
  'players', 'matches', 'match_players', 'trades', 'sabotage_events', 'coin_purchases', 'coin_transactions',
  'sessions', 'login_events', 'card_decks', 'player_blocks', 'battle_pass_subscriptions', 'battle_pass_progress',
  'shop_purchases', 'equipped_cosmetics', 'replays', 'clips', 'broker_partners',
  'async_daily', 'async_results', 'tournaments', 'tournament_registrations', 'friendships', 'player_presence',
  'notifications', 'admin_logs', 'admin_sessions', 'player_moderation_actions', 'player_reports', 'announcements',
];

function router() {
  const r = express.Router();

  // Site switches (server/featureFlags.js). The game server applies a change
  // within 5 seconds. A reason is required and every change is audit-logged.
  const featureFlags = require('../../server/featureFlags');
  r.get('/flags', async (req, res) => {
    try {
      const { data } = await supabase.from('app_settings').select('value, updated_at').eq('key', featureFlags.SETTING_KEY).maybeSingle();
      res.json({ flags: featureFlags.normalizeFlags(data && data.value), updatedAt: data ? data.updated_at : null, canEdit: ['super_admin', 'admin'].includes(req.admin && req.admin.role) });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  r.put('/flags', async (req, res) => {
    if (!['super_admin', 'admin'].includes(req.admin && req.admin.role)) return res.status(403).json({ error: 'Your role cannot change site switches' });
    const reason = String((req.body && req.body.reason) || '').trim();
    if (reason.length < 5) return res.status(400).json({ error: 'Say why (at least 5 characters). It goes in the audit log.' });
    const value = featureFlags.normalizeFlags(req.body && req.body.flags);
    try {
      const { data: before } = await supabase.from('app_settings').select('value').eq('key', featureFlags.SETTING_KEY).maybeSingle();
      const { error } = await supabase.from('app_settings').upsert({ key: featureFlags.SETTING_KEY, value, updated_at: new Date().toISOString() });
      if (error) throw error;
      await require('../lib/audit').audit(req, 'site_flags_update', 'app_settings', featureFlags.SETTING_KEY, { reason: reason.slice(0, 300), before: featureFlags.normalizeFlags(before && before.value), after: value });
      res.json({ success: true, flags: value });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  r.get('/health', async (req, res) => {
    const startedAt = Date.now();
    let gameServer = null;
    let gameServerError = null;
    try {
      gameServer = await internal.getLiveState();
    } catch (e) {
      gameServerError = e.message;
    }
    const roundTripMs = Date.now() - startedAt;

    let dbOk = false;
    if (isConfigured) {
      try {
        await supabase.from('players').select('id', { count: 'exact', head: true });
        dbOk = true;
      } catch (e) {}
    }

    res.json({
      adminServer: { uptimeSeconds: process.uptime(), memory: process.memoryUsage(), nodeVersion: process.version },
      gameServer: gameServer ? { reachable: true, ...gameServer } : { reachable: false, error: gameServerError },
      database: { configured: isConfigured, reachable: dbOk },
      internalBridgeRoundTripMs: roundTripMs,
      host: { loadavg: os.loadavg(), totalMemMb: Math.round(os.totalmem() / 1e6), freeMemMb: Math.round(os.freemem() / 1e6), cpuCount: os.cpus().length },
    });
  });

  r.get('/api-usage', async (req, res) => {
    const result = {
      supabase: { configured: isConfigured, tableCount: REAL_TABLES.length, rowCounts: {} },
      llmApis: {
        note: 'AI trading opponents are rule-based, not model-driven - no LLM involved there. The support chat widget (/api/support/chat) does call Anthropic\'s Claude API when ANTHROPIC_API_KEY is set - real usage/cost accrues per message once configured. ElevenLabs is not integrated.',
      },
    };
    if (isConfigured) {
      const counts = await Promise.all(REAL_TABLES.map((t) => supabase.from(t).select('id', { count: 'exact', head: true }).then((res) => [t, res.count]).catch(() => [t, null])));
      result.supabase.rowCounts = Object.fromEntries(counts);
    }
    res.json(result);
  });

  r.get('/errors', async (req, res) => {
    try {
      res.json(await internal.getErrors());
    } catch (e) {
      res.status(502).json({ error: `Game server unreachable: ${e.message}` });
    }
  });

  r.get('/engine-health', async (req, res) => {
    try {
      res.json(await internal.getEngineHealth());
    } catch (e) {
      res.status(502).json({ error: `Game server unreachable: ${e.message}` });
    }
  });

  r.get('/database', async (req, res) => {
    if (!isConfigured) return res.status(503).json({ error: 'Supabase not configured' });
    try {
      const counts = await Promise.all(REAL_TABLES.map((t) => supabase.from(t).select('id', { count: 'exact', head: true }).then((res) => [t, res.count]).catch(() => [t, null])));
      res.json({
        rowCounts: Object.fromEntries(counts),
        note: 'Row counts only - table byte-size, slowest-query, and index-usage stats need direct Postgres introspection (pg_stat_*), which this admin server does not have a path to run from the Supabase JS client.',
        backups: { managedBy: 'Supabase (project-level point-in-time recovery)', note: 'No custom backup job exists in this codebase - backup/restore is entirely Supabase\'s managed responsibility for this project.' },
      });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  return r;
}

module.exports = router;
