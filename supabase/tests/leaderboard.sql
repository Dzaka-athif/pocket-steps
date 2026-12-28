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
  club uuid; code text; began timestamptz := now() - interval '10 minutes'; today date := (now() at time zone 'UTC')::date;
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
  perform public.save_steps(jsonb_build_object(today, 2900), 900, began);
  perform public.save_steps(jsonb_build_object(today, 3000), 1000, began);
  perform public.save_steps(jsonb_build_object(today, 2950), 1000, began); -- arrived late, so the total stays
  perform pg_temp.fails(format('select public.save_steps(live_steps => 9000, live_since => %L)', began), 'more steps');
  perform pg_temp.fails('select public.save_steps(live_steps => 10)', 'more steps');
  perform pg_temp.fails($q$select public.save_steps(live_steps => 10, live_since => now() + interval '1 day')$q$, 'more steps');
  perform pg_temp.fails(format('select public.save_steps(jsonb_build_object(%L, 100001))', today), 'more steps');
  perform pg_temp.fails(format('select public.save_steps(jsonb_build_object(%L, -1))', today), 'more steps');
  perform pg_temp.fails($q$select public.save_steps('[1, 2]')$q$, 'days');
  perform pg_temp.fails($q$select public.save_steps((select jsonb_object_agg(n, 1) from generate_series(1, 101) n))$q$, 'days');
  -- Only days a board can show are kept: no future, and nothing before last month.
  perform public.save_steps(jsonb_build_object(today + 1, 7, (date_trunc('month', today) - interval '1 month')::date - 1, 7), 1000, began);
  assert (select count(*) from public.days) = 1, 'Kept a day no board shows';
  assert (select steps from public.days) = 3000, 'Wrong total for today';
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

set local role authenticated;

do $$
declare
  ann uuid := '00000000-0000-0000-0000-00000000000a';
  ben uuid := '00000000-0000-0000-0000-00000000000b';
  eve uuid := '00000000-0000-0000-0000-00000000000c';
  club uuid; began timestamptz := now() - interval '10 minutes'; board record;
  yesterday date := (now() at time zone 'UTC')::date - 1; week_steps bigint; month_steps bigint;
begin
  -- Days that finished earlier. Yesterday is always in the week and month being shown.
  perform pg_temp.act_as(ben);
  perform public.save_steps((select jsonb_object_agg(yesterday + 1 - ago, steps) from (values (1, 500), (7, 50), (8, 5), (20, 40)) as past (ago, steps)), 1000, began);
  select sum(steps) filter (where day >= date_trunc('week', yesterday)), sum(steps) filter (where day >= date_trunc('month', yesterday))
    into week_steps, month_steps from public.days where day <= yesterday;

  -- Ann sees Ben's steps on both boards, but not his days.
  perform pg_temp.act_as(ann);
  perform public.save_steps(jsonb_build_object(yesterday, 800));
  select group_id into club from public.my_groups();
  select * into board from public.group_board(club) where nickname = 'Ben';
  assert board.place = 1 and board.live = 1000 and board.today = 3000 and board.yesterday = 500 and board.week = week_steps
    and board.month = month_steps and not board.is_me, 'group board: ' || board::text;
  select * into board from public.global_board() where nickname = 'Ben';
  assert board.live = 1000 and board.today = 3000 and board.month = month_steps and not board.is_me, 'global board: ' || coalesce(board::text, 'missing');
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
  assert (select count(*) from public.live) = 0, 'Ann can read a walk that isn''t hers';
  assert not exists (select 1 from public.days where person_id <> ann), 'Ann can read days that aren''t hers';
  assert (select count(*) from public.people) = 1, 'Ann can read people directly';

  -- Eve isn't in the group.
  perform pg_temp.act_as(eve);
  perform public.set_profile('Eve', 'UTC');
  perform pg_temp.fails(format('select * from public.group_board(%L)', club), 'not in this group');
  -- The part both boards share would show anyone to anyone.
  perform pg_temp.fails(format('select * from public.board(array[%L]::uuid[], current_date)', ben), 'permission denied');
  perform pg_temp.fails('select * from public.groups', 'permission denied');
  perform pg_temp.fails('select * from public.members', 'permission denied');
  perform pg_temp.fails($q$insert into public.live (person_id, steps) values (auth.uid(), 99999)$q$, 'permission denied');
  perform pg_temp.fails('update public.live set steps = 99999', 'permission denied');
  perform pg_temp.fails('update public.days set steps = 99999', 'permission denied');

  perform pg_temp.act_as(ben);
  assert (select steps from public.live) = 1000, 'Ben''s walk changed';
  perform public.set_global(false);
  assert not exists (select 1 from public.global_board() where nickname = 'Ben'), 'Ben left the global board but is still on it';
  assert exists (select 1 from public.group_board(club) where nickname = 'Ben'), 'Leaving the global board took Ben out of his group';
  perform public.save_steps(jsonb_build_object(yesterday + 1, 3010)); -- the walk ended
  select * into board from public.group_board(club) where nickname = 'Ben';
  assert board.today = 3010 and board.yesterday = 500 and board.week = week_steps, 'Walking changed the wrong day: ' || board::text;
  assert (select live from public.group_board(club) where nickname = 'Ben') is null, 'Ben finished but still shows as walking';
  perform public.delete_me();
end $$;

-- Names, hiding and reporting. Ben is back.
reset role;
insert into auth.users (id) values ('00000000-0000-0000-0000-00000000000b');
set local role authenticated;
do $$
declare
  ann uuid := '00000000-0000-0000-0000-00000000000a';
  ben uuid := '00000000-0000-0000-0000-00000000000b';
  today date := (now() at time zone 'UTC')::date;
  bad text; crew uuid; code text;
begin
  perform pg_temp.act_as(ben);
  foreach bad in array array['Fuck', 'xXfuckerXx', 'f u c k', 'f.u.c.k', 'Sh1t', 'B!tch', 'Admin', 'StepHum', 'step hum', 'StepHum Team', 'ＦＵＣＫ'] loop
    perform pg_temp.fails(format('select public.set_profile(%L, %L)', bad, 'UTC'), 'can''t be used');
  end loop;
  -- Real names and words that only look like one.
  foreach bad in array array['Nazir', 'Therapist Jo', 'Pedometer fan', 'Peacock', 'Mass hits', 'Nigeria 1', 'Dick', '王芳', 'Ömer', '12345', 'Ben'] loop
    perform public.set_profile(bad, 'UTC');
  end loop;
  perform pg_temp.fails($q$select public.create_group('Shit walkers')$q$, 'can''t be used');
  perform public.save_steps(jsonb_build_object(today, 500));
  select group_id, invite into crew, code from public.create_group('Crew');

  perform pg_temp.act_as(ann);
  assert exists (select 1 from public.global_board() where nickname = 'Ben'), 'Ben isn''t on the board to begin with';
  perform pg_temp.fails($q$select public.hide_person('Ann')$q$, 'isn''t here');
  perform pg_temp.fails($q$select public.hide_person('Nobody at all')$q$, 'isn''t here');
  perform public.hide_person('ben');
  perform public.join_group(code);
  perform public.save_steps(jsonb_build_object(today, 100));
  assert (select place from public.group_board(crew) where is_me) = 2, 'Ann isn''t second to begin with';
  perform public.hide_person('Ben'); -- twice is fine
  assert not exists (select 1 from public.global_board() where nickname = 'Ben'), 'Ben is hidden but still there';
  assert not exists (select 1 from public.group_board(crew) where nickname = 'Ben'), 'Ben is hidden but still in the group';
  assert (select place from public.group_board(crew) where is_me) = 2, 'Hiding Ben moved Ann up';
  assert public.hidden_count() = 1, 'Wrong number of hidden people';
  perform public.show_everyone();
  assert exists (select 1 from public.global_board() where nickname = 'Ben'), 'Ben didn''t come back';
  perform pg_temp.fails($q$select public.report_person('Ben', 'other')$q$, 'reason');
  perform public.report_person('Ben', 'steps');
  perform public.report_person('Ben', 'steps');
  assert not exists (select 1 from public.global_board() where nickname = 'Ben'), 'Ann still sees who she reported';
  perform pg_temp.fails('select * from public.reports', 'permission denied');
  perform pg_temp.fails('select * from public.unseen', 'permission denied');
  perform pg_temp.fails('update public.people set is_hidden = false', 'permission denied');
  perform pg_temp.fails(format('select public.is_unseen(%L)', ben), 'permission denied');
end $$;

reset role;
do $$ begin
  assert (select count(*) from public.reports) = 1, 'A repeated report was kept twice';
  assert not (select is_hidden from public.people where nickname = 'Ben'), 'One report was enough to hide Ben';
end $$;
insert into auth.users (id) select ('00000000-0000-0000-0000-0000000000f' || n)::uuid from generate_series(1, 3) n;
insert into public.people (id, nickname, time_zone, created_at)
  select ('00000000-0000-0000-0000-0000000000f' || n)::uuid, 'Reporter ' || n, 'UTC', now() - make_interval(days => case n when 3 then 0 else 2 end)
  from generate_series(1, 3) n;
do $$
declare n integer;
begin
  -- Ann is new, and so is the third. Two older accounts aren't three.
  for n in 1..3 loop
    perform pg_temp.act_as(('00000000-0000-0000-0000-0000000000f' || n)::uuid);
    perform public.report_person('Ben', 'nickname');
  end loop;
  assert not (select is_hidden from public.people where nickname = 'Ben'), 'New accounts were enough to hide Ben';
  update public.people set created_at = now() - interval '2 days' where nickname = 'Reporter 3';
  perform public.report_person('Ben', 'steps');
  assert (select is_hidden from public.people where nickname = 'Ben'), 'Three reports didn''t hide Ben';
  assert not exists (select 1 from public.global_board() where nickname = 'Ben'), 'Everyone still sees Ben';
  perform pg_temp.act_as('00000000-0000-0000-0000-00000000000b');
  assert exists (select 1 from public.global_board() where is_me), 'Ben is missing from his own board';
  perform public.delete_me();
end $$;

do $$ begin
  assert not exists (select 1 from public.reports), 'Deleting an account left reports behind';
  assert not exists (select 1 from public.unseen where unseen_id = '00000000-0000-0000-0000-00000000000b'), 'Deleting an account left a hidden person behind';
  assert not exists (select 1 from public.live where person_id = '00000000-0000-0000-0000-00000000000b'), 'Deleting an account left walks behind';
  assert not exists (select 1 from public.days where person_id = '00000000-0000-0000-0000-00000000000b'), 'Deleting an account left days behind';
  assert not exists (select 1 from public.members where person_id = '00000000-0000-0000-0000-00000000000b'), 'Deleting an account left a membership behind';
  assert not has_function_privilege('anon', 'public.save_steps(jsonb, integer, timestamptz)', 'execute'), 'Anyone can save steps';
end $$;
rollback;
select 'All checks passed' as result;
