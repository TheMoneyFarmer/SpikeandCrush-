-- Native ads: placements carry a full ad (pictures, headline, text, button),
-- two new spots (a card in the competitions grid, a tile in the shop) and a
-- per-player daily cap. One ad shown in several spots shares an ad_group.
-- Idempotent: safe to run any number of times.

alter table public.sponsor_placements add column if not exists headline text;
alter table public.sponsor_placements add column if not exists body text;
alter table public.sponsor_placements add column if not exists images jsonb not null default '[]'::jsonb;
alter table public.sponsor_placements add column if not exists freq_cap int;
alter table public.sponsor_placements add column if not exists ad_group uuid;
create index if not exists sponsor_placements_group_idx on public.sponsor_placements (ad_group) where ad_group is not null;

do $$ begin
  alter table public.sponsor_placements add constraint sponsor_placements_headline_len check (headline is null or char_length(headline) <= 60);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.sponsor_placements add constraint sponsor_placements_body_len check (body is null or char_length(body) <= 125);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.sponsor_placements add constraint sponsor_placements_images_chk check (jsonb_typeof(images) = 'array' and jsonb_array_length(images) <= 5);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.sponsor_placements add constraint sponsor_placements_freq_chk check (freq_cap is null or freq_cap between 1 and 50);
exception when duplicate_object then null; end $$;

-- the two new spots
alter table public.sponsor_placements drop constraint if exists sponsor_placements_slot_chk;
alter table public.sponsor_placements add constraint sponsor_placements_slot_chk check (slot is null or slot in (
  'lobby_strip','competition_card','prematch','match_header_chip','spike_strip_tag','result_screen',
  'leaderboard_header','event_banner','email_footer','cosmetic','comp_grid_card','shop_tile'));

-- ad pictures live in the same public bucket as logos: JPG allowed, up to 2 MB
update storage.buckets
  set allowed_mime_types = array['image/png','image/svg+xml','image/webp','image/jpeg'],
      file_size_limit = 2097152
  where id = 'sponsor-logos';
