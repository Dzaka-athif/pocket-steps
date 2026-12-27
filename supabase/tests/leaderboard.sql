-- Checks the rules with three made-up people, then undoes everything.
-- Stops at the first thing that's wrong.
begin;

create function pg_temp.act_as(who uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true);
end $$;
create function pg_temp.fails(command text, expected text) returns void language plpgsql as $$
begin
  begin
    execute command;
  exception when others then
    if sqlerrm not like '%' || expected || '%' then raise exception 'Wrong error for %: %', command, sqlerrm; end if;
    return;
  end;
  raise exception 'Should have failed: %', command;
end $$;

insert into auth.users (id) values
  ('00000000-0000-0000-0000-00000000000a'), ('00000000-0000-0000-0000-00000000000b'), ('00000000-0000-0000-0000-00000000000c');
set local role authenticated;

do $$
declare
  ann uuid := '00000000-0000-0000-0000-00000000000a';
  ben uuid := '00000000-0000-0000-0000-00000000000b';
  eve uuid := '00000000-0000-0000-0000-00000000000c';
  club uuid; code text; walk uuid := gen_random_uuid(); began timestamptz := now() - interval '10 minutes'; board record;
begin
  perform pg_temp.act_as(ann);
  perform pg_temp.fails($q$select public.create_group('Club')$q$, 'nickname');
  perform pg_temp.fails($q$select public.set_profile('Ann', 'Nowhere')$q$, 'time zone');
  perform public.set_profile(' Ann ', 'UTC');
  select group_id, invite into club, code from public.create_group('Club');

  perform pg_temp.act_as(ben);
  perform pg_temp.fails($q$select public.set_profile('ANN', 'UTC')$q$, 'already has');
  perform public.set_profile('Ben', 'UTC');
  perform pg_temp.fails($q$select public.join_group('wrong')$q$, 'invite');
  perform public.join_group(code);
  perform public.join_group(code); -- twice is fine
  perform public.save_walk(walk, 900, began);
  perform public.save_walk(walk, 1000, began);
  perform public.save_walk(walk, 950, began); -- arrived late, so it's ignored
  perform pg_temp.fails(format('select public.save_walk(%L, 9000, %L)', walk, began), 'more steps');
  perform pg_temp.fails(format('select public.save_walk(gen_random_uuid(), 10, %L)', began), 'already on a walk');
  perform pg_temp.fails($q$select public.save_walk(gen_random_uuid(), 10, now() + interval '1 day')$q$, 'times');

end $$;

reset role;

-- Which days count, on dates where it's easy to get wrong. 28 December 2026 is a Monday.
do $$
declare
  want record; got record;
begin
  for want in select * from (values
    ('Monday shows all of last week',             'week',  '2026-12-28', '2026-12-28', '2026-12-21', '2026-12-27'),
    ('Tuesday starts the new week',               'week',  '2026-12-29', '2026-12-29', '2026-12-28', '2026-12-28'),
    ('Someone still on Sunday, seen from Monday', 'week',  '2026-12-27', '2026-12-28', '2026-12-21', '2026-12-26'),
    ('Someone still on Monday, seen from Tuesday','week',  '2026-12-28', '2026-12-29', '2026-12-28', '2026-12-27'),
    ('Someone already on Monday, seen from Sunday','week', '2026-12-28', '2026-12-27', '2026-12-21', '2026-12-27'),
    ('A week across two months',                  'week',  '2027-01-02', '2027-01-02', '2026-12-28', '2027-01-01'),
    ('The 1st shows all of last month',           'month', '2027-01-01', '2027-01-01', '2026-12-01', '2026-12-31'),
    ('The 2nd starts the new month',              'month', '2027-01-02', '2027-01-02', '2027-01-01', '2027-01-01'),
    ('February',                                  'month', '2027-03-01', '2027-03-01', '2027-02-01', '2027-02-28'),
    ('February in a leap year',                   'month', '2028-03-01', '2028-03-01', '2028-02-01', '2028-02-29')
  ) as t (name, period, here, viewer, first_day, last_day) loop
    select * into got from public.days_counted(want.period, want.here::date, want.viewer::date);
    assert got.first_day = want.first_day::date and got.last_day = want.last_day::date, want.name || ': ' || got::text;
  end loop;
end $$;

-- Days that finished earlier. Yesterday is always in the week and month being shown.
insert into public.days (person_id, day, steps)
select '00000000-0000-0000-0000-00000000000b', (now() at time zone 'UTC')::date - ago, steps
from (values (1, 500), (7, 50), (8, 5), (30, 40), (31, 4)) as past (ago, steps);
insert into public.days (person_id, day, steps)
values ('00000000-0000-0000-0000-00000000000a', (now() at time zone 'UTC')::date - 1, 800);
set local role authenticated;

do $$
declare
  ann uuid := '00000000-0000-0000-0000-00000000000a';
  ben uuid := '00000000-0000-0000-0000-00000000000b';
  eve uuid := '00000000-0000-0000-0000-00000000000c';
  club uuid; walk uuid; began timestamptz := now() - interval '10 minutes'; board record;
  yesterday date := (now() at time zone 'UTC')::date - 1; week_steps bigint; month_steps bigint;
begin
  perform pg_temp.act_as(ben);
  select id into walk from public.walks;
  select sum(steps) filter (where day >= date_trunc('week', yesterday)), sum(steps) filter (where day >= date_trunc('month', yesterday))
    into week_steps, month_steps from public.days where day <= yesterday;

  -- Ann sees Ben's steps on both boards, but not the walk itself.
  perform pg_temp.act_as(ann);
  select group_id into club from public.my_groups();
  select * into board from public.group_board(club) where nickname = 'Ben';
  assert board.place = 1 and board.live = 1000 and board.today = 1000 and board.yesterday = 500 and board.week = week_steps
    and board.month = month_steps and board.total = 1599 and not board.is_me, 'group board: ' || board::text;
  select * into board from public.global_board() where nickname = 'Ben';
  assert board.live = 1000 and board.today = 1000 and board.month = month_steps and not board.is_me, 'global board: ' || coalesce(board::text, 'missing');
  -- Ben leads today, but today doesn't count towards the others yet.
  assert (select nickname from public.group_board(club, 'today') limit 1) = 'Ben', 'Wrong leader today';
  assert (select nickname from public.group_board(club, 'yesterday') limit 1) = 'Ann', 'Wrong leader yesterday';
  assert (select nickname from public.group_board(club, 'week') limit 1) = 'Ann', 'Wrong leader this week';
  assert (select a.place < b.place from public.global_board('month') a, public.global_board('month') b
          where a.nickname = 'Ann' and b.nickname = 'Ben'), 'Wrong order for the month';
  perform pg_temp.fails(format('select * from public.group_board(%L, %L)', club, 'year'), 'period');
  perform pg_temp.fails($q$select * from public.global_board('year')$q$, 'period');
  assert (select last_day - first_day from public.board_dates('week')) = 6, 'A week isn''t seven days';
  assert (select yesterday between first_day and last_day from public.board_dates('month')), 'Wrong month';
  assert (select count(*) from public.group_board(club)) = 2, 'Someone is missing from the group';
  assert public.walking_now() >= 1, 'Nobody is walking';
  assert (select count(*) from public.walks) = 0, 'Ann can read a walk that isn''t hers';
  assert not exists (select 1 from public.days where person_id <> ann), 'Ann can read days that aren''t hers';
  assert (select count(*) from public.people) = 1, 'Ann can read people directly';
  -- Sending Ben's walk as Ann changes nothing.
  perform public.save_walk(walk, 1100, began);

  -- Eve isn't in the group.
  perform pg_temp.act_as(eve);
  perform public.set_profile('Eve', 'UTC');
  perform pg_temp.fails(format('select * from public.group_board(%L)', club), 'not in this group');
  -- The part both boards share would show anyone to anyone.
  perform pg_temp.fails(format('select * from public.board(array[%L]::uuid[], current_date)', ben), 'permission denied');
  perform pg_temp.fails('select * from public.groups', 'permission denied');
  perform pg_temp.fails('select * from public.members', 'permission denied');
  perform pg_temp.fails($q$insert into public.walks (id, person_id, steps, started_at) values (gen_random_uuid(), auth.uid(), 99999, now())$q$, 'permission denied');
  perform pg_temp.fails('update public.walks set steps = 99999', 'permission denied');
  perform pg_temp.fails('update public.days set steps = 99999', 'permission denied');
  perform pg_temp.fails($q$select public.save_walk(gen_random_uuid(), 100, now() - interval '3 days', now() - interval '3 days')$q$, 'times');
  -- A walk that ended yesterday but only arrives now counts for yesterday.
  perform public.save_walk(gen_random_uuid(), 100, began - interval '1 day', now() - interval '1 day');
  assert (select steps from public.days where day = (now() at time zone 'UTC')::date - 1) = 100, 'A late walk went to the wrong day';

  perform pg_temp.act_as(ben);
  assert (select steps from public.walks) = 1000, 'Ben''s walk changed';
  perform public.set_global(false);
  assert not exists (select 1 from public.global_board() where nickname = 'Ben'), 'Ben left the global board but is still on it';
  assert exists (select 1 from public.group_board(club) where nickname = 'Ben'), 'Leaving the global board took Ben out of his group';
  perform public.save_walk(walk, 1010, began, now());
  perform public.save_walk(walk, 1500, began); -- it has ended, so this is ignored
  assert (select steps from public.walks) = 1010, 'An ended walk changed';
  select * into board from public.group_board(club) where nickname = 'Ben';
  assert board.today = 1010 and board.yesterday = 500 and board.week = week_steps, 'Walking changed the wrong day: ' || board::text;
  assert (select live from public.group_board(club) where nickname = 'Ben') is null, 'Ben finished but still shows as walking';
  perform public.delete_me();
end $$;

reset role;
do $$ begin
  assert not exists (select 1 from public.walks where person_id = '00000000-0000-0000-0000-00000000000b'), 'Deleting an account left walks behind';
  assert not exists (select 1 from public.days where person_id = '00000000-0000-0000-0000-00000000000b'), 'Deleting an account left days behind';
  assert not exists (select 1 from public.members where person_id = '00000000-0000-0000-0000-00000000000b'), 'Deleting an account left a membership behind';
  assert not has_function_privilege('anon', 'public.save_walk(uuid, integer, timestamptz, timestamptz)', 'execute'), 'Anyone can save a walk';
end $$;
rollback;
select 'All checks passed' as result;
