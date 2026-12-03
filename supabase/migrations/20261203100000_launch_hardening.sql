-- Launch hardening (2026-12-03), from the Supabase security and performance
-- advisors on prod. No data changes; safe to re-run.

-- 1. Functions with a fixed search_path (advisor 0011).
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('claim_account_number', 'match_players_account_number', 'comp_accounts_account_number', 'trades_records', 'comp_positions_deal', 'pwa_event_bump')
  loop
    execute format('alter function %s set search_path = public, pg_temp', f.sig);
  end loop;
end $$;

-- 2. Row policies that ran auth.uid() once per row (advisor 0003), and a
--    duplicate SELECT policy on coin_transactions (advisor 0006). The kept
--    policy, coin_transactions_select_own, already limits a signed-in player
--    to their own rows.
drop policy if exists own_transactions on public.coin_transactions;

drop policy if exists support_conversations_owner_read on public.support_conversations;
create policy support_conversations_owner_read on public.support_conversations
  for select to authenticated
  using (user_id in (select p.id from public.players p where p.supabase_user_id = (select auth.uid())));

drop policy if exists support_messages_owner_read on public.support_messages;
create policy support_messages_owner_read on public.support_messages
  for select to authenticated
  using (visible_to_user and conversation_id in (
    select c.id from public.support_conversations c join public.players p on p.id = c.user_id
    where p.supabase_user_id = (select auth.uid())));

-- 3. Indexes for foreign keys without one (advisor 0001): faster player
--    lookups and account deletion as the player count grows.
create index if not exists admin_users_invited_by_fk_idx on public.admin_users (invited_by);
create index if not exists async_results_player_id_fk_idx on public.async_results (player_id);
create index if not exists async_results_daily_id_fk_idx on public.async_results (daily_id);
create index if not exists battle_pass_progress_player_id_fk_idx on public.battle_pass_progress (player_id);
create index if not exists battle_pass_subscriptions_player_id_fk_idx on public.battle_pass_subscriptions (player_id);
create index if not exists clips_match_id_fk_idx on public.clips (match_id);
create index if not exists clips_player_id_fk_idx on public.clips (player_id);
create index if not exists coaching_sessions_coach_id_fk_idx on public.coaching_sessions (coach_id);
create index if not exists coaching_sessions_student_id_fk_idx on public.coaching_sessions (student_id);
create index if not exists comp_partners_listing_id_fk_idx on public.comp_partners (listing_id);
create index if not exists comp_winners_account_id_fk_idx on public.comp_winners (account_id);
create index if not exists comp_winners_partner_id_fk_idx on public.comp_winners (partner_id);
create index if not exists comp_winners_player_id_fk_idx on public.comp_winners (player_id);
create index if not exists competition_entries_player_id_fk_idx on public.competition_entries (player_id);
create index if not exists competition_templates_partner_id_fk_idx on public.competition_templates (partner_id);
create index if not exists competitions_organizer_id_fk_idx on public.competitions (organizer_id);
create index if not exists competitions_sponsor_id_fk_idx on public.competitions (sponsor_id);
create index if not exists competitions_partner_id_fk_idx on public.competitions (partner_id);
create index if not exists equipped_cosmetics_player_id_fk_idx on public.equipped_cosmetics (player_id);
create index if not exists leads_player_id_fk_idx on public.leads (player_id);
create index if not exists listing_saves_competition_id_fk_idx on public.listing_saves (competition_id);
create index if not exists matches_winner_id_fk_idx on public.matches (winner_id);
create index if not exists notifications_from_player_id_fk_idx on public.notifications (from_player_id);
create index if not exists player_blocks_blocked_player_id_fk_idx on public.player_blocks (blocked_player_id);
create index if not exists player_moderation_actions_player_id_fk_idx on public.player_moderation_actions (player_id);
create index if not exists player_reports_reported_player_id_fk_idx on public.player_reports (reported_player_id);
create index if not exists player_reports_reporter_id_fk_idx on public.player_reports (reporter_id);
create index if not exists player_reports_match_id_fk_idx on public.player_reports (match_id);
create index if not exists prestige_events_player_id_fk_idx on public.prestige_events (player_id);
create index if not exists prize_claims_tournament_id_fk_idx on public.prize_claims (tournament_id);
create index if not exists prize_claims_competition_id_fk_idx on public.prize_claims (competition_id);
create index if not exists referral_clicks_partner_id_fk_idx on public.referral_clicks (partner_id);
create index if not exists referral_conversions_player_id_fk_idx on public.referral_conversions (player_id);
create index if not exists referral_conversions_partner_id_fk_idx on public.referral_conversions (partner_id);
create index if not exists referral_conversions_click_id_fk_idx on public.referral_conversions (click_id);
create index if not exists referral_payouts_partner_id_fk_idx on public.referral_payouts (partner_id);
create index if not exists sabotage_events_player_id_fk_idx on public.sabotage_events (player_id);
create index if not exists sabotage_events_target_player_id_fk_idx on public.sabotage_events (target_player_id);
create index if not exists school_weekly_player_id_fk_idx on public.school_weekly (player_id);
create index if not exists season_progress_player_id_fk_idx on public.season_progress (player_id);
create index if not exists season_resets_player_id_fk_idx on public.season_resets (player_id);
create index if not exists sponsor_report_tokens_sponsor_id_fk_idx on public.sponsor_report_tokens (sponsor_id);
create index if not exists support_conversations_assigned_admin_id_fk_idx on public.support_conversations (assigned_admin_id);
create index if not exists support_feedback_conversation_id_fk_idx on public.support_feedback (conversation_id);
create index if not exists support_kb_gaps_conversation_id_fk_idx on public.support_kb_gaps (conversation_id);
create index if not exists support_tickets_assigned_admin_id_fk_idx on public.support_tickets (assigned_admin_id);
create index if not exists tech_events_player_id_fk_idx on public.tech_events (player_id);
create index if not exists trader_ratings_target_id_fk_idx on public.trader_ratings (target_id);
create index if not exists trader_ratings_match_id_fk_idx on public.trader_ratings (match_id);
create index if not exists xp_events_player_id_fk_idx on public.xp_events (player_id);
