-- Partial close for competition positions (the Modify window's "Close part").
-- Atomic: the open position keeps the rest of its size; the closed part is
-- recorded as its own closed position (same symbol, side, entry and open time)
-- so trade history and stats see it as a normal manual close; the account's
-- balance and realised P&L take the closed part's P&L. Returns the new closed
-- row's id, or null when the position is no longer open or too small to split.
create or replace function public.comp_close_partial(p_position uuid, p_close_lots numeric, p_exit numeric, p_pnl numeric)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_pos comp_positions%rowtype;
  v_new uuid;
begin
  select * into v_pos from comp_positions where id = p_position and status = 'open' for update;
  if not found then return null; end if;
  if p_close_lots <= 0 or p_close_lots >= v_pos.lots then return null; end if;

  update comp_positions set lots = lots - p_close_lots where id = p_position;

  insert into comp_positions (account_id, competition_id, player_id, symbol, side, lots, entry_price,
                              stop_loss, take_profit, status, exit_price, exit_reason, pnl, opened_at, closed_at)
  values (v_pos.account_id, v_pos.competition_id, v_pos.player_id, v_pos.symbol, v_pos.side, p_close_lots, v_pos.entry_price,
          v_pos.stop_loss, v_pos.take_profit, 'closed', p_exit, 'manual', p_pnl, v_pos.opened_at, now())
  returning id into v_new;

  update comp_accounts set balance = balance + p_pnl, realised_pnl = realised_pnl + p_pnl where id = v_pos.account_id;
  return v_new;
end $$;

revoke execute on function public.comp_close_partial(uuid, numeric, numeric, numeric) from public, anon, authenticated;
