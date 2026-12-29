-- calendar_events : important dates that aren't goals, such as travel
-- plan_sessions   : one planned session a day. What the person really did stays in activities and workouts.
-- recovery        : one row a day, partly from Garmin and partly what the person reports

create table public.calendar_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  date date not null,
  title text not null check (char_length(title) between 1 and 120),
  kind text not null default 'other' check (kind in ('race', 'travel', 'other')),
  created_at timestamptz not null default now()
);
create index calendar_events_user_idx on public.calendar_events (user_id, date);

create table public.plan_sessions (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  date date not null,
  sport text not null check (sport in ('cycling', 'strength', 'running', 'mobility', 'rest')),
  title text not null check (char_length(title) between 1 and 120),
  detail text not null check (char_length(detail) between 1 and 1500),
  minutes int not null check (minutes between 0 and 600),
  intensity text not null check (intensity in ('rest', 'easy', 'moderate', 'hard')),
  keep_original boolean not null default false, -- the person turned down the recovery-based change
  updated_at timestamptz not null default now(),
  primary key (user_id, date)
);

create table public.recovery (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  date date not null,
  sleep_h real check (sleep_h between 0 and 24),            -- Garmin's estimate
  hrv int,
  hrv_low int,                                              -- below this is low for this person
  resting_hr int,
  resting_hr_week int,
  reported_sleep_h real check (reported_sleep_h between 0 and 24), -- wins over Garmin's
  feel text check (feel in ('fresh', 'ok', 'tired', 'worn_out')),
  primary key (user_id, date)
);

do $$
declare t text;
begin
  foreach t in array array['calendar_events', 'plan_sessions', 'recovery'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "own rows" on public.%I for all to authenticated
      using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;
