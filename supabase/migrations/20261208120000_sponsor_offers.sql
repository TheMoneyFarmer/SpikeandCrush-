-- Sponsor ribbon: a short offer under each sponsor's name ("50% deposit
-- bonus"), and the landing page as a sponsor spot. Safe to run twice.
alter table public.sponsor_placements add column if not exists offer text;
alter table public.sponsor_placements drop constraint if exists sponsor_placements_offer_len;
alter table public.sponsor_placements add constraint sponsor_placements_offer_len check (offer is null or char_length(offer) <= 28);

alter table public.sponsor_placements drop constraint if exists sponsor_placements_slot_chk;
alter table public.sponsor_placements add constraint sponsor_placements_slot_chk check (slot is null or slot in (
  'lobby_strip', 'competition_card', 'comp_grid_card', 'prematch', 'match_header_chip', 'spike_strip_tag',
  'result_screen', 'leaderboard_header', 'event_banner', 'shop_tile', 'email_footer', 'cosmetic', 'landing_partners'
));
