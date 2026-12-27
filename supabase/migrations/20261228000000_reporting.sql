-- Keeps offensive names off the boards, and lets people hide and report each other.
--
-- To look at reports: Supabase > Table Editor > reports. To take someone off every board,
-- turn on is_hidden for them in the people table. Turning it off brings them back.

alter table public.people add column is_hidden boolean not null default false;

-- Who doesn't want to see whom.
create table public.unseen (
  person_id uuid not null references public.people on delete cascade,
  unseen_id uuid not null references public.people on delete cascade,
  primary key (person_id, unseen_id)
);
create index unseen_unseen on public.unseen (unseen_id);

create table public.reports (
  id bigint generated always as identity primary key,
  person_id uuid not null references public.people on delete cascade,
  -- As it was then. They may change it.
  nickname text not null,
  reason text not null check (reason in ('nickname', 'steps')),
  reported_by uuid not null references public.people on delete cascade,
  created_at timestamptz not null default now(),
  unique (person_id, reported_by, reason)
);
create index reports_reported_by on public.reports (reported_by);

alter table public.unseen enable row level security;
alter table public.reports enable row level security;
revoke all on public.unseen, public.reports from anon, authenticated;

/* Whether a name can't be used. Numbers that stand in for letters count as those letters,
   and so does a word spelled out with gaps. Some words are only refused on their own,
   because they're also part of ordinary names. */
create function public.is_bad_name(name text) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  plain text := translate(lower(normalize(name, NFKC)), '0134578@$!', 'oieastbasi');
  parts text[] := array_remove(regexp_split_to_array(plain, '[^[:alpha:]]+'), '');
  part text;
begin
  if (select bool_and(char_length(p) = 1) from unnest(parts) p) then
    parts := array[array_to_string(parts, '')];
  end if;
  -- "pocket steps" is two words.
  if array_to_string(parts, '') like '%pocketsteps%' then return true; end if;
  foreach part in array parts loop
    if part = any (array[
      'shit', 'nazi', 'rapist', 'rape', 'pussy', 'cock', 'penis', 'vagina', 'wank', 'spic', 'chink',
      'gook', 'coon', 'paki', 'twat', 'cum', 'pedo', 'paedo', 'kike', 'kkk', 'heil', 'retard',
      'fag', 'puta', 'puto', 'mierda', 'pendejo', 'salope', 'connard', 'fotze', 'memek', 'bangsat',
      'admin', 'administrator', 'moderator', 'support'
    ]) or part ~ any (array[
      'fuck', 'cunt', 'nigger', 'nigga', 'faggot', 'bitch', 'whore', 'slut', 'wanker', 'porn',
      'jizz', 'dildo', 'blowjob', 'handjob', 'tranny', 'molest', 'hitler', 'pedophile',
      'paedophile', 'shithead', 'bullshit', 'asshole', 'arsehole', 'motherf', 'kontol', 'ngentot',
      'jancok', 'hurensohn', 'arschloch'
    ]) then
      return true;
    end if;
  end loop;
  return false;
end $$;

create function public.check_name() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  -- Nicknames and group names.
  before text := case when tg_op = 'UPDATE' then to_jsonb(old) ->> tg_argv[0] end;
  after text := to_jsonb(new) ->> tg_argv[0];
begin
  if after is distinct from before and public.is_bad_name(after) then
    raise exception 'That name can''t be used here. Pick another one' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger check_nickname before insert or update on public.people
  for each row execute function public.check_name('nickname');
create trigger check_group_name before insert or update on public.groups
  for each row execute function public.check_name('name');

/* Whether the person asking shouldn't see this one. Everyone sees themselves. */
create function public.is_unseen(other uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select other <> auth.uid() and (
    exists (select 1 from public.people p where p.id = other and p.is_hidden)
    or exists (select 1 from public.unseen u where u.person_id = auth.uid() and u.unseen_id = other)
  )
$$;

/* Someone else, by the nickname on a board. */
create function public.someone(nickname text) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  found_id uuid;
begin
  select p.id into found_id from public.people p where lower(p.nickname) = lower(someone.nickname);
  if found_id is null or found_id = public.me() then
    raise exception 'That person isn''t here any more' using errcode = 'P0001';
  end if;
  return found_id;
end $$;

/* Takes someone off every board you look at. They aren't told. */
create function public.hide_person(nickname text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.unseen (person_id, unseen_id) values (public.me(), public.someone(hide_person.nickname))
  on conflict do nothing;
end $$;

create function public.show_everyone() returns void
language sql security definer set search_path = '' as $$
  delete from public.unseen u where u.person_id = auth.uid()
$$;

create function public.hidden_count() returns bigint
language sql stable security definer set search_path = '' as $$
  select count(*) from public.unseen u where u.person_id = auth.uid()
$$;

/* Reports someone, and hides them from you. After three people reported them, nobody sees
   them until somebody has looked at it. Reports from accounts less than a day old are kept
   but don't count towards the three, so making a few accounts isn't enough. */
create function public.report_person(nickname text, reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  person uuid := public.me();
  other uuid := public.someone(report_person.nickname);
begin
  if report_person.reason not in ('nickname', 'steps') then
    raise exception 'Unknown reason' using errcode = 'P0001';
  end if;
  if (select count(*) from public.reports r where r.reported_by = person and r.created_at > now() - interval '1 day') >= 20 then
    raise exception 'That''s a lot of reports for one day. Try again tomorrow' using errcode = 'P0001';
  end if;
  insert into public.reports (person_id, nickname, reason, reported_by)
  select other, p.nickname, report_person.reason, person from public.people p where p.id = other
  on conflict do nothing;
  perform public.hide_person(report_person.nickname);
  if (
    select count(distinct r.reported_by) from public.reports r join public.people p on p.id = r.reported_by
    where r.person_id = other and p.created_at < now() - interval '1 day'
  ) >= 3 then
    update public.people p set is_hidden = true where p.id = other;
  end if;
end $$;

/* As before, without the people you don't see. Places still count them. */
create or replace function public.group_board(group_id uuid, period text default 'today')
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
    from public.board(array(
      select m.person_id from public.members m where m.group_id = group_board.group_id and not public.is_unseen(m.person_id)
    ), public.my_today()) b
    order by 1, b.nickname;
end $$;

create or replace function public.global_board(period text default 'today')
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
      where p.is_global and (not p.is_hidden or p.id = person) and d.steps > 0 and d.day between c.first_day and c.last_day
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
    where not public.is_unseen(shown.person_id)
    order by shown.place, b.nickname;
end $$;

-- Functions can be called by anyone unless that's taken away.
revoke execute on function
  public.is_bad_name(text), public.check_name(), public.is_unseen(uuid), public.someone(text), public.hide_person(text),
  public.show_everyone(), public.hidden_count(), public.report_person(text, text)
from public, anon, authenticated;
grant execute on function
  public.hide_person(text), public.show_everyone(), public.hidden_count(), public.report_person(text, text)
to authenticated;
