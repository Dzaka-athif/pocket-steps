-- Friend groups with a weekly leaderboard.
--
-- What each person can see:
--   their own walks, in full;
--   for people in their groups: nickname, this week's steps, and whether they're
--   walking now. Never someone's individual walks.
-- Nobody writes to these tables directly. Every change goes through a function
-- below, which checks it first.

create table public.people (
  id uuid primary key references auth.users on delete cascade,
  nickname text not null check (char_length(nickname) between 1 and 24 and nickname = btrim(nickname)),
  created_at timestamptz not null default now()
);

create table public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 40 and name = btrim(name)),
  -- Goes in the invite link. Long enough that nobody can guess one.
  invite text not null unique default encode(extensions.gen_random_bytes(12), 'hex'),
  -- Decides when Monday starts, so everyone's week restarts together.
  time_zone text not null,
  created_at timestamptz not null default now()
);

create table public.members (
  group_id uuid not null references public.groups on delete cascade,
  person_id uuid not null references public.people on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (group_id, person_id)
);
create index members_person on public.members (person_id);

create table public.walks (
  -- Made by the phone, so sending the same walk twice doesn't count it twice.
  id uuid primary key,
  person_id uuid not null references public.people on delete cascade,
  steps integer not null check (steps >= 0),
  started_at timestamptz not null,
  ended_at timestamptz,
  updated_at timestamptz not null default now(),
  check (ended_at >= started_at)
);
create index walks_person_started on public.walks (person_id, started_at desc);

alter table public.people enable row level security;
alter table public.groups enable row level security;
alter table public.members enable row level security;
alter table public.walks enable row level security;

-- Supabase lets signed-in people reach new tables by default. Take that away,
-- then allow only reading your own rows.
revoke all on public.people, public.groups, public.members, public.walks from anon, authenticated;
grant select on public.people, public.walks to authenticated;
create policy "Read yourself" on public.people for select to authenticated using (id = (select auth.uid()));
create policy "Read your own walks" on public.walks for select to authenticated using (person_id = (select auth.uid()));

-- Every function runs with the owner's rights, so each one checks who is asking.

/* Who is asking. Stops if they haven't picked a nickname yet. */
create function public.me() returns uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.people where id = auth.uid()) then
    raise exception 'Pick a nickname first' using errcode = 'P0001';
  end if;
  return auth.uid();
end $$;

create function public.set_nickname(nickname text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in first' using errcode = 'P0001';
  end if;
  insert into public.people (id, nickname) values (auth.uid(), btrim(set_nickname.nickname))
  on conflict (id) do update set nickname = excluded.nickname;
end $$;

create function public.create_group(name text, time_zone text) returns table (group_id uuid, invite text)
language plpgsql security definer set search_path = '' as $$
declare
  person uuid := public.me();
  made public.groups;
begin
  if not exists (select 1 from pg_catalog.pg_timezone_names z where z.name = create_group.time_zone) then
    raise exception 'Unknown time zone' using errcode = 'P0001';
  end if;
  if (select count(*) from public.members m where m.person_id = person) >= 20 then
    raise exception 'You can be in 20 groups at most' using errcode = 'P0001';
  end if;
  insert into public.groups (name, time_zone) values (btrim(create_group.name), create_group.time_zone) returning * into made;
  insert into public.members (group_id, person_id) values (made.id, person);
  return query select made.id, made.invite;
end $$;

create function public.join_group(invite text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  person uuid := public.me();
  found_id uuid;
begin
  -- Locked, so two people can't both take the last place.
  select g.id into found_id from public.groups g where g.invite = join_group.invite for update;
  if found_id is null then
    raise exception 'That invite doesn''t work' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.members m where m.group_id = found_id and m.person_id = person) then
    return found_id;
  end if;
  if (select count(*) from public.members m where m.group_id = found_id) >= 50 then
    raise exception 'This group is full' using errcode = 'P0001';
  end if;
  if (select count(*) from public.members m where m.person_id = person) >= 20 then
    raise exception 'You can be in 20 groups at most' using errcode = 'P0001';
  end if;
  insert into public.members (group_id, person_id) values (found_id, person);
  return found_id;
end $$;

create function public.leave_group(group_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.members m where m.group_id = leave_group.group_id and m.person_id = auth.uid();
end $$;

create function public.my_groups() returns table (group_id uuid, name text, invite text, people bigint)
language sql stable security definer set search_path = '' as $$
  select g.id, g.name, g.invite, (select count(*) from public.members a where a.group_id = g.id)
  from public.groups g join public.members m on m.group_id = g.id
  where m.person_id = auth.uid()
  order by m.joined_at
$$;

/* Sent while walking, about once a minute, and once more at the end. Counts are
   running totals, so a lost message is corrected by the next one. */
create function public.save_walk(id uuid, steps integer, started_at timestamptz, ended_at timestamptz default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  person uuid := public.me();
  until timestamptz := least(coalesce(save_walk.ended_at, now()), now());
begin
  -- One at a time for each person, so two walks can't slip past the checks together.
  perform 1 from public.people p where p.id = person for update;
  if save_walk.started_at > now() + interval '2 minutes' or save_walk.started_at < now() - interval '7 days'
     or until < save_walk.started_at - interval '2 minutes' or until - save_walk.started_at > interval '12 hours' then
    raise exception 'Those times don''t look right' using errcode = 'P0001';
  end if;
  -- Nobody walks more than 4 steps a second. The extra 60 allows for clocks that differ.
  if save_walk.steps < 0 or save_walk.steps > 60 + 4 * greatest(extract(epoch from until - save_walk.started_at), 0) then
    raise exception 'That''s more steps than anyone can walk' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from public.walks w
    where w.person_id = person and w.id <> save_walk.id
      and w.started_at < until and coalesce(w.ended_at, w.updated_at) > save_walk.started_at
  ) then
    raise exception 'You were already on a walk then' using errcode = 'P0001';
  end if;
  insert into public.walks as w (id, person_id, steps, started_at, ended_at)
  values (save_walk.id, person, save_walk.steps, save_walk.started_at,
          case when save_walk.ended_at is null then null else greatest(until, save_walk.started_at) end)
  on conflict on constraint walks_pkey do update
    set steps = greatest(w.steps, excluded.steps), ended_at = excluded.ended_at, updated_at = now()
    -- Only your own walk, and never one that has ended.
    where w.person_id = person and w.ended_at is null and w.started_at = excluded.started_at;
end $$;

create function public.leaderboard(group_id uuid)
returns table (person_id uuid, nickname text, steps bigint, walking_now boolean, is_me boolean)
language plpgsql stable security definer set search_path = '' as $$
declare
  monday timestamptz;
begin
  -- The same answer whether the group doesn't exist or you're not in it.
  select date_trunc('week', now() at time zone g.time_zone) at time zone g.time_zone into monday
  from public.groups g join public.members m on m.group_id = g.id
  where g.id = leaderboard.group_id and m.person_id = auth.uid();
  if monday is null then
    raise exception 'You''re not in this group' using errcode = 'P0001';
  end if;
  return query
    select p.id, p.nickname, coalesce(sum(w.steps), 0)::bigint,
      -- Phones report about once a minute.
      coalesce(bool_or(w.ended_at is null and w.updated_at > now() - interval '3 minutes'), false),
      p.id = auth.uid()
    from public.members m
    join public.people p on p.id = m.person_id
    left join public.walks w on w.person_id = p.id and w.started_at >= monday
    where m.group_id = leaderboard.group_id
    group by p.id, p.nickname
    order by 3 desc, p.nickname;
end $$;

/* Removes everything about you, for good. Apple requires this inside the app. */
create function public.delete_me() returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from auth.users u where u.id = auth.uid();
end $$;

/* Groups nobody is in any more. */
create function public.clear_empty_group() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.groups g where g.id = old.group_id
    and not exists (select 1 from public.members m where m.group_id = old.group_id);
  return null;
end $$;
create trigger clear_empty_group after delete on public.members
  for each row execute function public.clear_empty_group();

-- Functions can be called by anyone unless that's taken away.
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.set_nickname(text), public.create_group(text, text), public.join_group(text), public.leave_group(uuid),
  public.my_groups(), public.save_walk(uuid, integer, timestamptz, timestamptz), public.leaderboard(uuid), public.delete_me()
to authenticated;
