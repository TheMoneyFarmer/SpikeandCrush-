-- Security pass B1.5/B1.6: the admin Integrity page's review decisions.
-- Flags themselves are recomputed from match data each time the page loads;
-- this table only remembers what an admin decided about each one.
-- Safe to run more than once.
create table if not exists public.integrity_flags (
  key text primary key,
  kind text not null,
  player_ids uuid[] not null default '{}',
  status text not null default 'open' check (status in ('open', 'reviewed', 'dismissed', 'warned')),
  note text,
  score numeric,
  evidence jsonb not null default '{}'::jsonb,
  reviewed_by text,
  reviewed_at timestamptz,
  first_seen timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.integrity_flags enable row level security;
-- No policies: only the servers (service role) read or write it.
revoke all on table public.integrity_flags from anon, authenticated;
