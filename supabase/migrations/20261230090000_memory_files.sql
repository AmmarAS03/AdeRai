-- Derived memory as files, and a searchable copy of what was said.
--   memory_files     : the files. Each current row in memories is one line of one file.
--   memory_documents : the files as readable text, with memory.md as the index. A view, so it is never out of date.
--   episodes         : what was said, one row per message, for searching past conversations.

create table public.memory_files (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  path text not null check (path ~ '^([a-z0-9-]+/)?[a-z0-9-]+\.md$' and path <> 'memory.md' and char_length(path) <= 80),
  description text not null check (char_length(description) between 1 and 200),
  created_at timestamptz not null default now(),
  primary key (user_id, path)
);

alter table public.memories add column path text;

-- Health notes have extra protection, so the folder and the category must always agree.
create function public.is_health_path(p text) returns boolean language sql immutable set search_path = ''
as $$ select p = 'health.md' or p like 'health/%' $$;

create function public.file_memory() returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  new.path := coalesce(new.path, case new.category
    when 'health' then 'health.md' when 'equipment' then 'equipment.md' when 'schedule' then 'schedule.md'
    when 'preference' then 'preferences/training.md' else 'profile.md' end);
  new.category := case
    when public.is_health_path(new.path) then 'health'
    when new.path like 'equipment%' then 'equipment' when new.path like 'schedule%' then 'schedule'
    when new.path like 'preferences/%' then 'preference' else 'other' end;
  if tg_op = 'UPDATE' and old.category = 'health' and new.category <> 'health' then
    raise exception 'A health note has to stay in a health file';
  end if;
  insert into public.memory_files (user_id, path, description) values (new.user_id, new.path, case new.path
    when 'profile.md' then 'Who they are as an athlete: experience, level, where they train, work and life around it'
    when 'health.md' then 'Injuries, pain, cramps and conditions, and what helped'
    when 'equipment.md' then 'Bikes, trainer, weights and other kit they own or lack'
    when 'schedule.md' then 'Days and times they can or cannot train'
    when 'preferences/training.md' then 'How they like to train'
    when 'preferences/communication.md' then 'How they want the coach to talk to them'
    else 'Notes about ' || replace(regexp_replace(new.path, '^.*/|\.md$', '', 'g'), '-', ' ') end)
  on conflict (user_id, path) do nothing;
  return new;
end;
$$;

alter table public.memory_files enable row level security;
create policy "own rows" on public.memory_files for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
revoke all on public.memory_files from anon, authenticated;
grant select, insert, update, delete on public.memory_files to authenticated;

create trigger memories_file before insert or update of path, category on public.memories
  for each row execute function public.file_memory();
update public.memories set path = null; -- files the existing notes by category
alter table public.memories
  alter column path set not null,
  add foreign key (user_id, path) references public.memory_files (user_id, path) on update cascade;
create index memories_path_idx on public.memories (user_id, path);

create view public.memory_documents with (security_invoker = true) as
with lines as (
  select f.user_id, f.path, f.description, count(m.id)::int as notes, max(m.updated_at) as updated_at,
    string_agg('- **' || m.title || '** ' || m.content || coalesce(' (healed ' || m.past_since || ')', ''), E'\n' order by m.created_at, m.id) as body
  from public.memory_files f
  left join public.memories m on m.user_id = f.user_id and m.path = f.path and m.retired_at is null
  group by f.user_id, f.path, f.description
)
select user_id, path, description, notes, updated_at, '# ' || path || E'\n' || description || E'\n\n' || body as content
from lines where notes > 0
union all
select user_id, 'memory.md', 'Index of every file, written automatically', sum(notes)::int, max(updated_at),
  E'# memory.md\n\n' || string_agg('- ' || path || ' (' || notes || '): ' || description, E'\n' order by path)
from lines where notes > 0 group by user_id;
revoke all on public.memory_documents from anon, authenticated;
grant select on public.memory_documents to authenticated;

-- Past conversations. messages stays the untouched record; this is the copy that can be searched,
-- and emptied when the person asks to forget something.
create table public.episodes (
  seq bigint primary key references public.messages (seq) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  chat_id uuid not null,
  role text not null check (role in ('user', 'assistant')),
  said_at timestamptz not null,
  text text not null,
  hidden boolean not null default false,
  embedding extensions.vector(768),
  search tsvector generated always as (to_tsvector('english', text)) stored,
  check (not hidden or (text = '' and embedding is null)),
  foreign key (chat_id, user_id) references public.chats (id, user_id) on delete cascade
);
create index episodes_chat_idx on public.episodes (chat_id, seq);
create index episodes_search_idx on public.episodes using gin (search);
alter table public.episodes enable row level security;
create policy "own rows" on public.episodes for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
revoke all on public.episodes from anon, authenticated;
grant select, insert, update on public.episodes to authenticated;

create function public.unindexed_messages(p_limit int default 100)
returns table (seq bigint, chat_id uuid, role text, parts jsonb, created_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  select m.seq, m.chat_id, m.role, m.parts, m.created_at from public.messages m
  where not exists (select 1 from public.episodes e where e.seq = m.seq) order by m.seq limit least(greatest(p_limit, 1), 200);
$$;

create function public.search_episodes(p_query text, p_embedding extensions.vector(768) default null, p_skip_chat uuid default null, p_person_only boolean default false, p_limit int default 5)
returns table (session_id uuid, said_at timestamptz, role text, text text, score double precision)
language sql stable security invoker set search_path = '' as $$
  with q as (
    select nullif(replace(plainto_tsquery('english', p_query)::text, '&', '|'), '')::tsquery as words
  ), scored as (
    select e.*, coalesce(1 - (e.embedding operator(extensions.<=>) p_embedding), 0) as meaning,
      coalesce(ts_rank(e.search, q.words, 32), 0)::double precision as keyword
    from public.episodes e cross join q
    where not e.hidden and e.text <> '' and e.chat_id is distinct from p_skip_chat and (not p_person_only or e.role = 'user')
  )
  select s.chat_id, s.said_at, s.role, left(s.text, 600), s.meaning + s.keyword from scored s
  where s.meaning > 0.5 or s.keyword > 0
  order by s.meaning + s.keyword desc, s.said_at desc limit least(greatest(p_limit, 1), 20);
$$;

drop function public.search_memories(text, extensions.vector, int);
create function public.search_memories(p_query text, p_embedding extensions.vector(768) default null, p_limit int default 8)
returns table (id uuid, path text, category text, title text, content text, updated_at timestamptz, past_since date, score double precision)
language sql stable security invoker set search_path = '' as $$
  with q as (
    select nullif(replace(plainto_tsquery('english', p_query)::text, '&', '|'), '')::tsquery as words
  ), scored as (
    select m.*, coalesce(1 - (m.embedding operator(extensions.<=>) p_embedding), 0) as meaning,
      coalesce(ts_rank(m.search, q.words, 32), 0)::double precision as keyword
    from public.memories m cross join q where m.retired_at is null
  )
  select s.id, s.path, s.category, s.title, s.content, s.updated_at, s.past_since, s.meaning + s.keyword from scored s
  where s.meaning > 0.5 or s.keyword > 0
  order by s.meaning + s.keyword desc, s.updated_at desc limit least(greatest(p_limit, 1), 20);
$$;

-- Forgets a note, the notes it was merged from, and the past messages that said it.
create function public.forget_memory(p_id uuid) returns text
language plpgsql security invoker set search_path = '' as $$
declare v_title text;
begin
  select title into v_title from public.memories where id = p_id and retired_at is null;
  if v_title is null then return null; end if;
  with recursive gone as (
    select id from public.memories where id = p_id
    union select m.id from public.memories m join gone on m.merged_into = gone.id
  )
  update public.episodes e set hidden = true, text = '', embedding = null
  from gone join public.memories g on g.id = gone.id where not e.hidden
    and (1 - (e.embedding operator(extensions.<=>) g.embedding) > 0.7
      or (numnode(plainto_tsquery('english', g.title)) > 0 and e.search @@ plainto_tsquery('english', g.title)));
  delete from public.memories where id = p_id;
  return v_title;
end;
$$;

-- reader 2 files notes. It starts from the first message, so older conversations are filed too.
alter table public.dreams add column reader smallint not null default 1;
alter table public.dreams drop constraint dreams_user_id_last_seq_key, add unique (user_id, reader, last_seq);

drop function public.apply_dream(bigint, jsonb, jsonb, jsonb);
create function public.apply_dream(p_last_seq bigint, p_notes jsonb, p_files jsonb, p_writes jsonb, p_moves jsonb, p_retire jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
declare w jsonb; v_new uuid; v_count int;
begin
  insert into public.dreams (last_seq, notes, reader) values (p_last_seq, p_notes, 2);
  insert into public.memory_files (path, description)
    select f ->> 'path', f ->> 'description' from jsonb_array_elements(p_files) f on conflict (user_id, path) do nothing;

  for w in select value from jsonb_array_elements(p_writes) loop
    insert into public.memories (path, title, content, past_since, embedding)
    values (w ->> 'path', w ->> 'title', w ->> 'content', (w ->> 'past_since')::date, (w ->> 'embedding')::extensions.vector)
    returning id into v_new;
    update public.memories set retired_at = now(), retired_reason = 'Replaced', merged_into = v_new
    where retired_at is null and id in (select value::uuid from jsonb_array_elements_text(w -> 'replaces'));
    get diagnostics v_count = row_count;
    if v_count <> jsonb_array_length(w -> 'replaces') then raise exception 'A note changed during the clean-up'; end if;
  end loop;

  update public.memories m set path = v.value ->> 'path' from jsonb_array_elements(p_moves) v
  where m.id = (v.value ->> 'id')::uuid and m.retired_at is null;
  get diagnostics v_count = row_count;
  if v_count <> jsonb_array_length(p_moves) then raise exception 'A note changed during the clean-up'; end if;

  update public.memories m set retired_at = now(), retired_reason = r.value ->> 'reason' from jsonb_array_elements(p_retire) r
  where m.id = (r.value ->> 'id')::uuid and m.retired_at is null and m.category <> 'health';
end;
$$;

do $$
declare f text;
begin
  foreach f in array array['is_health_path(text)', 'file_memory()', 'unindexed_messages(int)', 'forget_memory(uuid)',
    'search_episodes(text, extensions.vector, uuid, boolean, int)', 'search_memories(text, extensions.vector, int)',
    'apply_dream(bigint, jsonb, jsonb, jsonb, jsonb, jsonb)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
