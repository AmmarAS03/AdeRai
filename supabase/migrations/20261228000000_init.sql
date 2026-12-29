-- Coach schema.
--   chats / messages : episodic memory. The raw record; the app can add to it but never edit it.
--   memories         : derived memory. Distilled facts the coach saves, updates and deletes.
--   workouts / sets  : exact numbers, queried with SQL rather than remembered.

create extension if not exists vector with schema extensions;

create table public.chats (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  created_at timestamptz not null default now(),
  unique (id, user_id)
);
create index chats_user_created_idx on public.chats (user_id, created_at desc);

create table public.messages (
  seq bigint generated always as identity primary key,
  id text not null check (char_length(id) between 1 and 100),
  chat_id uuid not null,
  user_id uuid not null default auth.uid(),
  role text not null check (role in ('user', 'assistant')),
  parts jsonb not null,
  created_at timestamptz not null default now(),
  unique (chat_id, id),
  -- The composite key guarantees a message belongs to the same user as its chat.
  foreign key (chat_id, user_id) references public.chats (id, user_id) on delete cascade
);
create index messages_chat_seq_idx on public.messages (chat_id, seq);

create table public.workouts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  performed_on date not null,
  title text not null check (char_length(title) between 1 and 120),
  notes text check (char_length(notes) <= 1000),
  created_at timestamptz not null default now(),
  unique (id, user_id)
);
create index workouts_user_date_idx on public.workouts (user_id, performed_on desc);

create table public.workout_sets (
  id bigint generated always as identity primary key,
  workout_id uuid not null,
  user_id uuid not null default auth.uid(),
  position int not null,
  exercise text not null check (char_length(exercise) between 1 and 80),
  reps int check (reps between 1 and 1000),
  weight_kg numeric(6, 2) check (weight_kg between 0 and 1000),
  duration_seconds int check (duration_seconds between 1 and 86400),
  check (reps is not null or duration_seconds is not null),
  foreign key (workout_id, user_id) references public.workouts (id, user_id) on delete cascade
);
create index workout_sets_workout_idx on public.workout_sets (workout_id, position);

create table public.memories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  category text not null check (category in ('health', 'goal', 'preference', 'schedule', 'equipment', 'other')),
  title text not null check (char_length(title) between 1 and 100),
  content text not null check (char_length(content) between 1 and 1000),
  -- Null when the embedding call failed; keyword search still finds the row.
  embedding extensions.vector(768),
  search tsvector generated always as (to_tsvector('english', title || ' ' || content)) stored,
  source_chat_id uuid references public.chats (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index memories_user_updated_idx on public.memories (user_id, updated_at desc);
create index memories_search_idx on public.memories using gin (search);
-- No vector index: one person has at most a few hundred memories, and an exact scan is faster and more accurate there.

alter table public.chats enable row level security;
alter table public.messages enable row level security;
alter table public.workouts enable row level security;
alter table public.workout_sets enable row level security;
alter table public.memories enable row level security;

create policy "own chats" on public.chats for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "read own messages" on public.messages for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "add own messages" on public.messages for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "own workouts" on public.workouts for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own sets" on public.workout_sets for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own memories" on public.memories for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- Explicit grants, so access doesn't depend on a project's default privileges.
revoke all on public.chats, public.messages, public.workouts, public.workout_sets, public.memories from anon, authenticated;
grant select, insert, delete on public.chats to authenticated;
grant select, insert on public.messages to authenticated;
grant select, insert, delete on public.workouts, public.workout_sets to authenticated;
grant select, insert, update, delete on public.memories to authenticated;

-- Saves a workout and its sets together, or not at all.
create function public.log_workout(p_performed_on date, p_title text, p_notes text, p_sets jsonb)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if coalesce(jsonb_array_length(p_sets), 0) = 0 then
    raise exception 'A workout needs at least one set';
  end if;

  insert into public.workouts (performed_on, title, notes)
  values (p_performed_on, p_title, p_notes)
  returning id into v_id;

  insert into public.workout_sets (workout_id, position, exercise, reps, weight_kg, duration_seconds)
  select v_id, s.ordinality, lower(trim(s.value ->> 'exercise')), (s.value ->> 'reps')::int,
         (s.value ->> 'weight_kg')::numeric, (s.value ->> 'duration_seconds')::int
  from jsonb_array_elements(p_sets) with ordinality as s;

  return v_id;
end;
$$;

-- Hybrid search: meaning (vector) plus exact words (full text).
-- Any query word can match, so "knee squat pain" finds "knee hurts on squats".
create function public.search_memories(p_query text, p_embedding extensions.vector(768) default null, p_limit int default 8)
returns table (id uuid, category text, title text, content text, updated_at timestamptz, score double precision)
language sql
stable
security invoker
set search_path = ''
as $$
  with q as (
    select nullif(replace(plainto_tsquery('english', p_query)::text, '&', '|'), '')::tsquery as words
  ), scored as (
    select m.*,
      coalesce(1 - (m.embedding operator(extensions.<=>) p_embedding), 0) as meaning,
      coalesce(ts_rank(m.search, q.words, 32), 0)::double precision as keyword
    from public.memories m cross join q
  )
  select s.id, s.category, s.title, s.content, s.updated_at, s.meaning + s.keyword as score
  from scored s
  where s.meaning > 0.5 or s.keyword > 0
  order by score desc, s.updated_at desc
  limit least(greatest(p_limit, 1), 20);
$$;

revoke all on function public.log_workout(date, text, text, jsonb) from public, anon;
revoke all on function public.search_memories(text, extensions.vector, int) from public, anon;
grant execute on function public.log_workout(date, text, text, jsonb) to authenticated;
grant execute on function public.search_memories(text, extensions.vector, int) to authenticated;
