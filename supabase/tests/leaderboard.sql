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
  perform public.set_profile(' Ann ', 'Australia/Sydney');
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

  -- Ann sees Ben's steps on both boards, but not the walk itself.
  perform pg_temp.act_as(ann);
  select * into board from public.group_board(club) where nickname = 'Ben';
  assert board.place = 1 and board.live = 1000 and board.total = 1000 and not board.is_me, 'group board: ' || board::text;
  assert (select count(*) from public.group_board(club)) = 2, 'Someone is missing from the group';
  -- Skipped in the first minutes of a day, when Ben's walk began in the one before.
  if began >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC' then
    select * into board from public.global_board() where nickname = 'Ben';
    assert board.live = 1000 and board.today = 1000 and board.week = 1000 and not board.is_me, 'global board: ' || coalesce(board::text, 'missing');
  end if;
  assert public.walking_now() >= 1, 'Nobody is walking';
  assert (select count(*) from public.walks) = 0, 'Ann can read a walk that isn''t hers';
  assert (select count(*) from public.people) = 1, 'Ann can read people directly';
  -- Sending Ben's walk as Ann changes nothing.
  perform public.save_walk(walk, 1100, began);

  -- Eve isn't in the group.
  perform pg_temp.act_as(eve);
  perform public.set_profile('Eve', 'UTC');
  perform pg_temp.fails(format('select * from public.group_board(%L)', club), 'not in this group');
  -- The part both boards share would show anyone to anyone.
  perform pg_temp.fails(format('select * from public.board(array[%L]::uuid[])', ben), 'permission denied');
  perform pg_temp.fails('select * from public.groups', 'permission denied');
  perform pg_temp.fails('select * from public.members', 'permission denied');
  perform pg_temp.fails($q$insert into public.walks (id, person_id, steps, started_at) values (gen_random_uuid(), auth.uid(), 99999, now())$q$, 'permission denied');
  perform pg_temp.fails('update public.walks set steps = 99999', 'permission denied');

  perform pg_temp.act_as(ben);
  assert (select steps from public.walks) = 1000, 'Ben''s walk changed';
  perform public.set_global(false);
  assert not exists (select 1 from public.global_board() where nickname = 'Ben'), 'Ben left the global board but is still on it';
  assert exists (select 1 from public.group_board(club) where nickname = 'Ben'), 'Leaving the global board took Ben out of his group';
  perform public.save_walk(walk, 1010, began, now());
  perform public.save_walk(walk, 1500, began); -- it has ended, so this is ignored
  assert (select steps from public.walks) = 1010, 'An ended walk changed';
  assert (select live from public.group_board(club) where nickname = 'Ben') is null, 'Ben finished but still shows as walking';
  perform public.delete_me();
end $$;

reset role;
do $$ begin
  assert (select count(*) from public.walks) = 0, 'Deleting an account left walks behind';
  assert (select count(*) from public.members) = 1, 'Deleting an account left a membership behind';
  assert not has_function_privilege('anon', 'public.save_walk(uuid, integer, timestamptz, timestamptz)', 'execute'), 'Anyone can save a walk';
end $$;
rollback;
select 'All checks passed' as result;
