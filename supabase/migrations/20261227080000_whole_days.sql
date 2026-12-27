-- Boards count every step in a day, not only walks recorded with Pocket Steps. The phone
-- sends its total for each day, so past walks aren't kept here at all.
--
-- What each person can see now:
--   their own days, and the walk they're on;
--   for everyone on a board: nickname, steps today, yesterday, this week and this month,
--   and, while they're walking, the steps of that walk. Never when they walked.

drop function public.group_board(uuid, text), public.global_board(text), public.board(uuid[], date),
  public.walking_now(), public.save_walk(uuid, integer, timestamptz, timestamptz);
drop table public.walks;

-- The walk someone is on now. Removed when it ends.
create table public.live (
  person_id uuid primary key references public.people on delete cascade,
  steps integer not null check (steps >= 0),
  updated_at timestamptz not null default now()
);
create index live_updated on public.live (updated_at);
alter table public.live enable row level security;
revoke all on public.live from anon, authenticated;
grant select on public.live to authenticated;
create policy "Read your own live walk" on public.live for select to authenticated using (person_id = (select auth.uid()));

/* Sent about every 10 seconds while walking, and when the phone has news about earlier
   days. `days` holds the total for each day, like {"2026-12-27": 8123}. Totals only grow,
   so a late or repeated message does no harm. `live_steps` is null when not walking. */
create function public.save_steps(days jsonb default '{}', live_steps integer default null, live_since timestamptz default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  person uuid := public.me();
  here date := public.my_today();
begin
  if jsonb_typeof(save_steps.days) is distinct from 'object' or (select count(*) from jsonb_object_keys(save_steps.days)) > 100 then
    raise exception 'Those days don''t look right' using errcode = 'P0001';
  end if;
  if exists (select 1 from jsonb_each_text(save_steps.days) e where e.value::numeric not between 0 and 100000) then
    raise exception 'That''s more steps than anyone can walk' using errcode = 'P0001';
  end if;
  -- Only what a board can show: this month and last month. Other days are left out.
  insert into public.days as d (person_id, day, steps)
  select person, e.key::date, e.value::integer from jsonb_each_text(save_steps.days) e
  where e.key::date between (date_trunc('month', here) - interval '1 month')::date and here
  on conflict on constraint days_pkey do update set steps = greatest(d.steps, excluded.steps);

  if save_steps.live_steps is null then
    delete from public.live l where l.person_id = person;
    return;
  end if;
  -- Nobody walks more than 4 steps a second. The extra 60 allows for clocks that differ.
  if save_steps.live_since is null or save_steps.live_since > now() + interval '2 minutes' or save_steps.live_steps < 0
     or save_steps.live_steps > 60 + 4 * greatest(extract(epoch from now() - save_steps.live_since), 0) then
    raise exception 'That''s more steps than anyone can walk' using errcode = 'P0001';
  end if;
  insert into public.live (person_id, steps) values (person, save_steps.live_steps)
  on conflict (person_id) do update set steps = excluded.steps, updated_at = now();
end $$;

/* One row for each person. `live` is the steps of the walk they're on now, or null
   when they aren't walking. Both boards use this. */
create function public.board(person_ids uuid[], viewer date)
returns table (person_id uuid, nickname text, live integer, today bigint, yesterday bigint, week bigint, month bigint)
language sql stable security definer set search_path = '' as $$
  select p.id, p.nickname,
    -- A phone that goes quiet for a minute isn't live any more.
    (select l.steps from public.live l where l.person_id = p.id and l.updated_at > now() - interval '1 minute'),
    coalesce(sum(d.steps) filter (where d.day = here.today), 0)::bigint,
    coalesce(sum(d.steps) filter (where d.day = here.today - 1), 0)::bigint,
    coalesce(sum(d.steps) filter (where d.day between w.first_day and w.last_day), 0)::bigint,
    coalesce(sum(d.steps) filter (where d.day between m.first_day and m.last_day), 0)::bigint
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
returns table (place bigint, nickname text, live integer, today bigint, yesterday bigint, week bigint, month bigint, is_me boolean)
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
      b.nickname, b.live, b.today, b.yesterday, b.week, b.month, b.person_id = auth.uid()
    from public.board(array(select m.person_id from public.members m where m.group_id = group_board.group_id), public.my_today()) b
    order by 1, b.nickname;
end $$;

/* The first 100 for that period, and always your own place if you walked in it. */
create function public.global_board(period text default 'today')
returns table (place bigint, nickname text, live integer, today bigint, yesterday bigint, week bigint, month bigint, is_me boolean)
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
      where p.is_global and d.steps > 0 and d.day between c.first_day and c.last_day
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
    select shown.place, b.nickname, b.live, b.today, b.yesterday, b.week, b.month, b.person_id = person
    from shown join public.board(array(select shown.person_id from shown), viewer) b on b.person_id = shown.person_id
    order by shown.place, b.nickname;
end $$;

/* How many people are walking right now, to show even when you know nobody. */
create function public.walking_now() returns bigint
language sql stable security definer set search_path = '' as $$
  select count(*) from public.live l where l.updated_at > now() - interval '1 minute'
$$;

-- Functions can be called by anyone unless that's taken away.
revoke execute on function
  public.save_steps(jsonb, integer, timestamptz), public.board(uuid[], date),
  public.group_board(uuid, text), public.global_board(text), public.walking_now()
from public, anon, authenticated;
grant execute on function
  public.save_steps(jsonb, integer, timestamptz), public.group_board(uuid, text), public.global_board(text), public.walking_now()
to authenticated;
