-- daily_health       : what the watch measured each day, for the dashboard
-- activities.profile : the shape of an activity (relative height, power or heart rate), never positions
-- dreams             : each clean-up of the notes: how far through the record it read and what it changed
-- memories.retired_at: a note a clean-up replaced or set aside. Kept, but never shown to the coach.

create table public.daily_health (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  date date not null,
  steps int,
  stress int,
  intensity_minutes int, -- vigorous minutes count double, as Garmin does
  body_battery_high int,
  body_battery_wake int,
  body_battery_now int,
  hr_low int,
  hr_high int,
  heart_rate jsonb not null default '[]',   -- [hour, bpm], averaged per half hour
  body_battery jsonb not null default '[]', -- [hour, level], only the readings Garmin gives
  primary key (user_id, date)
);
alter table public.activities add column profile jsonb;

alter table public.memories
  add column retired_at timestamptz,
  add column retired_reason text check (char_length(retired_reason) <= 300),
  -- Cascades, so forgetting a merged note also forgets the notes it was made from.
  add column merged_into uuid references public.memories (id) on delete cascade;
create index memories_merged_idx on public.memories (merged_into);

create table public.dreams (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  last_seq bigint not null, -- newest message read
  notes jsonb not null default '[]',
  unique (user_id, last_seq) -- two at once can't both be saved
);

do $$
declare t text;
begin
  foreach t in array array['daily_health', 'dreams'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "own rows" on public.%I for all to authenticated
      using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;
grant select, insert, update, delete on public.daily_health to authenticated;
grant select, insert on public.dreams to authenticated;

create or replace function public.search_memories(p_query text, p_embedding extensions.vector(768) default null, p_limit int default 8)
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
    where m.retired_at is null
  )
  select s.id, s.category, s.title, s.content, s.updated_at, s.meaning + s.keyword as score
  from scored s
  where s.meaning > 0.5 or s.keyword > 0
  order by score desc, s.updated_at desc
  limit least(greatest(p_limit, 1), 20);
$$;

-- Saves a whole clean-up, or none of it. Fails if a note changed in the meantime.
create function public.apply_dream(p_last_seq bigint, p_notes jsonb, p_writes jsonb, p_retire jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  w jsonb;
  v_new uuid;
  v_count int;
begin
  insert into public.dreams (last_seq, notes) values (p_last_seq, p_notes);

  for w in select value from jsonb_array_elements(p_writes) loop
    insert into public.memories (category, title, content, past_since, embedding)
    values (w ->> 'category', w ->> 'title', w ->> 'content', (w ->> 'past_since')::date, (w ->> 'embedding')::extensions.vector)
    returning id into v_new;

    update public.memories set retired_at = now(), retired_reason = 'Replaced', merged_into = v_new
    where retired_at is null and id in (select value::uuid from jsonb_array_elements_text(w -> 'replaces'));
    get diagnostics v_count = row_count;
    if v_count <> jsonb_array_length(w -> 'replaces') then
      raise exception 'A note changed during the clean-up';
    end if;
  end loop;

  update public.memories m set retired_at = now(), retired_reason = r.value ->> 'reason'
  from jsonb_array_elements(p_retire) r
  where m.id = (r.value ->> 'id')::uuid and m.retired_at is null and m.category <> 'health';
end;
$$;
revoke all on function public.apply_dream(bigint, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.apply_dream(bigint, jsonb, jsonb, jsonb) to authenticated;
