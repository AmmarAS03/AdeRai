-- goals            : what the person is working towards
-- activities       : Garmin summaries, numbers only. GPS positions are never stored.
-- journal_entries  : what the coach noticed and advised, so it can follow up later
-- memories.past_since : a health note that has healed is kept as history instead of deleted

alter table public.memories add column past_since date;

create table public.goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  detail text not null check (char_length(detail) between 1 and 1000),
  target_date date,
  status text not null default 'active' check (status in ('active', 'done', 'dropped')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index goals_user_idx on public.goals (user_id, status, target_date);

create table public.activities (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id bigint not null, -- Garmin's activity id
  name text,
  type text not null,
  started_at timestamptz not null,
  local_date date not null,
  duration_s int not null,
  moving_s int,
  distance_m int,
  elevation_m int,
  avg_hr int,
  max_hr int,
  avg_power int,
  norm_power int,
  cadence int,
  tss real,
  intensity real,
  load real,
  best_5s int,
  best_1min int,
  best_5min int,
  best_20min int,
  hr_zone_s int[] not null default '{}',
  power_zone_s int[] not null default '{}',
  quarters jsonb, -- the activity split in four, worked out from the FIT file when first needed
  synced_at timestamptz not null default now(),
  primary key (user_id, id)
);
create index activities_user_date_idx on public.activities (user_id, local_date desc);

create table public.garmin_sync (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  last_synced_at timestamptz not null
);

create table public.journal_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  activity_id bigint,
  observation text not null check (char_length(observation) between 1 and 600),
  advice text not null check (char_length(advice) between 1 and 600),
  created_at timestamptz not null default now(),
  foreign key (user_id, activity_id) references public.activities (user_id, id) on delete cascade
);
create index journal_user_idx on public.journal_entries (user_id, created_at desc);

do $$
declare t text;
begin
  foreach t in array array['goals', 'activities', 'garmin_sync', 'journal_entries'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "own rows" on public.%I for all to authenticated
      using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;
grant select, insert, update, delete on public.goals to authenticated;
grant select, insert, update, delete on public.activities, public.garmin_sync to authenticated;
grant select, insert, delete on public.journal_entries to authenticated;
