-- A leaderboard for everyone, and for groups people make.
--
-- What each person can see:
--   their own walks, in full;
--   for everyone on a board: nickname, steps today, yesterday, this week, this month
--   and in total, and, while they're walking, the steps of that walk. Never past
--   walks, or when they were.
-- Everyone is on the global board unless they turn it off, so the app has to say
-- so when they pick a nickname.
-- Nobody writes to these tables directly. Every change goes through a function
-- below, which checks it first.

create table public.people (
  id uuid primary key references auth.users on delete cascade,
  nickname text not null check (char_length(nickname) between 1 and 24 and nickname = btrim(nickname)),
  -- Whether they show up on the global board. Groups are separate.
  is_global boolean not null default true,
  -- Their day starts at midnight where they are.
  time_zone text not null,
  created_at timestamptz not null default now()
);
-- Nobody can pass as someone else on a board.
create unique index people_nickname on public.people (lower(nickname));

create table public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 40 and name = btrim(name)),
  -- Goes in the invite link. Long enough that nobody can guess one.
  invite text not null unique default encode(extensions.gen_random_bytes(12), 'hex'),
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
create index walks_started on public.walks (started_at);

-- Steps for each day, by the walker's own calendar. The boards read this. A walk past
-- midnight is split between both days.
create table public.days (
  person_id uuid not null references public.people on delete cascade,
  day date not null,
  steps integer not null check (steps >= 0),
  primary key (person_id, day)
);
create index days_day on public.days (day);

alter table public.people enable row level security;
alter table public.groups enable row level security;
alter table public.members enable row level security;
alter table public.walks enable row level security;
alter table public.days enable row level security;

-- Supabase lets signed-in people reach new tables by default. Take that away,
-- then allow only reading your own rows.
revoke all on public.people, public.groups, public.members, public.walks, public.days from anon, authenticated;
grant select on public.people, public.walks, public.days to authenticated;
create policy "Read yourself" on public.people for select to authenticated using (id = (select auth.uid()));
create policy "Read your own walks" on public.walks for select to authenticated using (person_id = (select auth.uid()));
create policy "Read your own days" on public.days for select to authenticated using (person_id = (select auth.uid()));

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

create function public.set_profile(nickname text, time_zone text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in first' using errcode = 'P0001';
  end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names z where z.name = set_profile.time_zone) then
    raise exception 'Unknown time zone' using errcode = 'P0001';
  end if;
  insert into public.people (id, nickname, time_zone) values (auth.uid(), btrim(set_profile.nickname), set_profile.time_zone)
  on conflict (id) do update set nickname = excluded.nickname, time_zone = excluded.time_zone;
exception when unique_violation then
  raise exception 'Someone already has that nickname' using errcode = 'P0001';
end $$;

/* Joins or leaves the global board. */
create function public.set_global(is_global boolean) returns void
language sql security definer set search_path = '' as $$
  update public.people p set is_global = set_global.is_global where p.id = auth.uid()
$$;

create function public.create_group(name text) returns table (group_id uuid, invite text)
language plpgsql security definer set search_path = '' as $$
declare
  person uuid := public.me();
  made public.groups;
begin
  if (select count(*) from public.members m where m.person_id = person) >= 20 then
    raise exception 'You can be in 20 groups at most' using errcode = 'P0001';
  end if;
  insert into public.groups (name) values (btrim(create_group.name)) returning * into made;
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

/* Sent while walking, about every 10 seconds, and once more at the end. Counts are
   running totals, so a lost message is corrected by the next one. */
create function public.save_walk(id uuid, steps integer, started_at timestamptz, ended_at timestamptz default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  person uuid := public.me();
  until timestamptz := least(coalesce(save_walk.ended_at, now()), now());
  zone text;
  saved public.walks;
  added integer;
begin
  -- One at a time for each person, so two walks can't slip past the checks together.
  select p.time_zone into zone from public.people p where p.id = person for update;
  if save_walk.started_at > now() + interval '2 minutes'
     -- A walk can arrive a day late, so last week's result settles when Monday ends.
     or until < now() - interval '1 day'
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
  select * into saved from public.walks w where w.id = save_walk.id;
  -- Only your own walk, and never one that has ended.
  if saved.id is not null
     and (saved.person_id <> person or saved.ended_at is not null or saved.started_at <> save_walk.started_at) then
    return;
  end if;
  added := greatest(save_walk.steps - coalesce(saved.steps, 0), 0);
  insert into public.walks as w (id, person_id, steps, started_at, ended_at)
  values (save_walk.id, person, save_walk.steps, save_walk.started_at,
          case when save_walk.ended_at is null then null else greatest(until, save_walk.started_at) end)
  on conflict on constraint walks_pkey do update
    set steps = greatest(w.steps, excluded.steps), ended_at = excluded.ended_at, updated_at = now();
  -- New steps go to the day they were reported for. An ending the phone could only send
  -- later still goes to the day the walk ended, so a finished day can grow then.
  if added > 0 then
    insert into public.days as d (person_id, day, steps) values (person, (until at time zone zone)::date, added)
    on conflict on constraint days_pkey do update set steps = d.steps + excluded.steps;
  end if;
end $$;

/* The days a board counts for one person. `here` is the date where they live, and
   `viewer` is the date where the person looking lives.

   Weeks run Monday to Sunday and months from the 1st to the last day. They don't line
   up and don't need to: each day counts once in its week and once in its month. Only
   finished days count, so the board follows the viewer's last finished day. On a Monday
   that's Sunday, which shows all of last week instead of an empty board, and on the
   1st it shows all of last month. */
create function public.days_counted(period text, here date, viewer date) returns table (first_day date, last_day date)
language sql immutable set search_path = '' as $$
  select here, here where period = 'today'
  union all
  select here - 1, here - 1 where period = 'yesterday'
  union all
  select date_trunc(period, viewer - 1)::date,
    least((date_trunc(period, viewer - 1) + ('1 ' || period)::interval)::date - 1, here - 1)
  where period in ('week', 'month')
$$;

/* The date where the person asking lives. */
create function public.my_today() returns date
language sql stable security definer set search_path = '' as $$
  select (now() at time zone p.time_zone)::date from public.people p where p.id = auth.uid()
$$;

/* The whole week or month a board is showing, for its title. */
create function public.board_dates(period text) returns table (first_day date, last_day date)
language sql stable security definer set search_path = '' as $$
  -- Someone far enough ahead has finished every day in it.
  select c.first_day, c.last_day
  from public.days_counted(period, case when period in ('week', 'month') then 'infinity'::date else public.my_today() end, public.my_today()) c
$$;

/* One row for each person. `live` is the steps of the walk they're on now, or null
   when they aren't walking. Both boards use this. */
create function public.board(person_ids uuid[], viewer date)
returns table (person_id uuid, nickname text, live integer, today bigint, yesterday bigint, week bigint, month bigint, total bigint)
language sql stable security definer set search_path = '' as $$
  select p.id, p.nickname,
    -- A phone that goes quiet for a minute isn't live any more.
    (select max(w.steps) from public.walks w
     where w.person_id = p.id and w.ended_at is null and w.updated_at > now() - interval '1 minute'
       and w.started_at > now() - interval '12 hours'),
    coalesce(sum(d.steps) filter (where d.day = here.today), 0)::bigint,
    coalesce(sum(d.steps) filter (where d.day = here.today - 1), 0)::bigint,
    coalesce(sum(d.steps) filter (where d.day between w.first_day and w.last_day), 0)::bigint,
    coalesce(sum(d.steps) filter (where d.day between m.first_day and m.last_day), 0)::bigint,
    coalesce(sum(d.steps), 0)::bigint
  from public.people p
  cross join lateral (select (now() at time zone p.time_zone)::date as today) here
  cross join lateral public.days_counted('week', here.today, board.viewer) w
  cross join lateral public.days_counted('month', here.today, board.viewer) m
  left join public.days d on d.person_id = p.id
  where p.id = any (board.person_ids)
  group by p.id, here.today, w.first_day, w.last_day, m.first_day, m.last_day
$$;

/* `period` is today, yesterday, week or month, and decides the places. */
create function public.group_board(group_id uuid, period text default 'today')
returns table (place bigint, nickname text, live integer, today bigint, yesterday bigint, week bigint, month bigint, total bigint, is_me boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  -- The same answer whether the group doesn't exist or you're not in it.
  if not exists (select 1 from public.members m where m.group_id = group_board.group_id and m.person_id = auth.uid()) then
    raise exception 'You''re not in this group' using errcode = 'P0001';
  end if;
  if group_board.period not in ('today', 'yesterday', 'week', 'month') then
    raise exception 'Unknown period' using errcode = 'P0001';
  end if;
  return query
    select rank() over (order by case group_board.period
        when 'today' then b.today when 'yesterday' then b.yesterday when 'week' then b.week else b.month end desc),
      b.nickname, b.live, b.today, b.yesterday, b.week, b.month, b.total, b.person_id = auth.uid()
    from public.board(array(select m.person_id from public.members m where m.group_id = group_board.group_id), public.my_today()) b
    order by 1, b.nickname;
end $$;

/* The first 100 for that period, and always your own place if you walked in it. */
create function public.global_board(period text default 'today')
returns table (place bigint, nickname text, live integer, today bigint, yesterday bigint, week bigint, month bigint, total bigint, is_me boolean)
language plpgsql stable security definer set search_path = '' as $$
declare
  person uuid := public.me();
  viewer date := public.my_today();
begin
  if global_board.period not in ('today', 'yesterday', 'week', 'month') then
    raise exception 'Unknown period' using errcode = 'P0001';
  end if;
  return query
    with walked as (
      select d.person_id, sum(d.steps)::bigint as steps
      from public.days d join public.people p on p.id = d.person_id
      cross join lateral public.days_counted(global_board.period, (now() at time zone p.time_zone)::date, viewer) c
      where p.is_global and d.day between c.first_day and c.last_day
        -- Only there to skip old days quickly.
        and d.day > viewer - 35
      group by d.person_id
    ), placed as (
      select walked.person_id, rank() over (order by walked.steps desc) as place,
        row_number() over (order by walked.steps desc, walked.person_id) as line
      from walked
    ), shown as (
      select placed.* from placed where placed.line <= 100 or placed.person_id = person
    )
    select shown.place, b.nickname, b.live, b.today, b.yesterday, b.week, b.month, b.total, b.person_id = person
    from shown join public.board(array(select shown.person_id from shown), viewer) b on b.person_id = shown.person_id
    order by shown.place, b.nickname;
end $$;

/* How many people are walking right now, to show even when you know nobody. */
create function public.walking_now() returns bigint
language sql stable security definer set search_path = '' as $$
  select count(distinct w.person_id) from public.walks w
  where w.ended_at is null and w.updated_at > now() - interval '1 minute' and w.started_at > now() - interval '12 hours'
$$;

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
  public.set_profile(text, text), public.set_global(boolean), public.create_group(text), public.join_group(text), public.leave_group(uuid),
  public.my_groups(), public.save_walk(uuid, integer, timestamptz, timestamptz),
  public.group_board(uuid, text), public.global_board(text), public.board_dates(text),
  public.walking_now(), public.delete_me()
to authenticated;
