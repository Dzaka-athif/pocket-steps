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
  perform pg_temp.fails($q$select public.create_group('Club', 'UTC')$q$, 'nickname');
  perform public.set_nickname(' Ann ');
  perform pg_temp.fails($q$select public.create_group('Club', 'Nowhere')$q$, 'time zone');
  select group_id, invite into club, code from public.create_group('Club', 'Australia/Sydney');

  perform pg_temp.act_as(ben);
  perform public.set_nickname('Ben');
  perform pg_temp.fails($q$select public.join_group('wrong')$q$, 'invite');
  perform public.join_group(code);
  perform public.join_group(code); -- twice is fine
  perform public.save_walk(walk, 900, began);
  perform public.save_walk(walk, 1000, began);
  perform public.save_walk(walk, 950, began); -- arrived late, so it's ignored
  perform pg_temp.fails(format('select public.save_walk(%L, 9000, %L)', walk, began), 'more steps');
  perform pg_temp.fails(format('select public.save_walk(gen_random_uuid(), 10, %L)', began), 'already on a walk');
  perform pg_temp.fails($q$select public.save_walk(gen_random_uuid(), 10, now() + interval '1 day')$q$, 'times');

  -- Ann sees Ben's total, but not his walk.
  perform pg_temp.act_as(ann);
  select * into board from public.leaderboard(club) limit 1;
  if began >= date_trunc('week', now() at time zone 'Australia/Sydney') at time zone 'Australia/Sydney' then
    assert board.nickname = 'Ben' and board.steps = 1000 and board.walking_now and not board.is_me, 'leaderboard: ' || board::text;
  end if;
  assert (select count(*) from public.walks) = 0, 'Ann can read a walk that isn''t hers';
  assert (select count(*) from public.people) = 1, 'Ann can read people directly';
  -- Sending Ben's walk as Ann changes nothing.
  perform public.save_walk(walk, 1100, began);

  -- Eve isn't in the group.
  perform pg_temp.act_as(eve);
  perform public.set_nickname('Eve');
  perform pg_temp.fails(format('select * from public.leaderboard(%L)', club), 'not in this group');
  perform pg_temp.fails('select * from public.groups', 'permission denied');
  perform pg_temp.fails('select * from public.members', 'permission denied');
  perform pg_temp.fails($q$insert into public.walks (id, person_id, steps, started_at) values (gen_random_uuid(), auth.uid(), 99999, now())$q$, 'permission denied');
  perform pg_temp.fails('update public.walks set steps = 99999', 'permission denied');

  perform pg_temp.act_as(ben);
  assert (select steps from public.walks) = 1000, 'Ben''s walk changed';
  perform public.save_walk(walk, 1010, began, now());
  perform public.save_walk(walk, 1500, began); -- it has ended, so this is ignored
  assert (select steps from public.walks) = 1010, 'An ended walk changed';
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
