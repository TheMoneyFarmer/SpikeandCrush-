-- Chart School (branch chart-school): saved progress, the practice balance,
-- the weekly board and charts an admin removed. Server and admin only: RLS on,
-- no client policies. Safe to re-run. Coins move only through the coin ledger
-- (types school_stars and school_boss); the practice balance is play money for
-- learning and is never paid out.

create table if not exists public.school_state (
  player_id uuid primary key references public.players(id) on delete cascade,
  practice_balance numeric(14,2) not null default 10000 check (practice_balance >= 0),
  total_score bigint not null default 0,
  streak int not null default 0,
  streak_day date,
  updated_at timestamptz not null default now()
);

create table if not exists public.school_progress (
  player_id uuid not null references public.players(id) on delete cascade,
  level_id int not null,
  best_stars int not null default 0 check (best_stars between 0 and 3),
  best_score int not null default 0,
  plays int not null default 0,
  first_at timestamptz,
  best_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (player_id, level_id)
);
create index if not exists school_progress_level_idx on public.school_progress (level_id, best_stars desc);

create table if not exists public.school_weekly (
  week date not null,
  player_id uuid not null references public.players(id) on delete cascade,
  score bigint not null default 0,
  updated_at timestamptz not null default now(),
  primary key (week, player_id)
);
create index if not exists school_weekly_week_idx on public.school_weekly (week, score desc);

create table if not exists public.school_chart_blocks (
  chart_id text primary key,
  reason text,
  blocked_by text,
  created_at timestamptz not null default now()
);

alter table public.school_state enable row level security;
alter table public.school_progress enable row level security;
alter table public.school_weekly enable row level security;
alter table public.school_chart_blocks enable row level security;
