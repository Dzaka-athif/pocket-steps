-- Hiding someone in a group doesn't move you up. Everyone's board already worked this way.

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
    with placed as (
      select rank() over (order by case group_board.period
          when 'today' then b.today when 'yesterday' then b.yesterday when 'week' then b.week else b.month end desc) as place, b.*
      from public.board(array(select m.person_id from public.members m where m.group_id = group_board.group_id), public.my_today()) b
    )
    select p.place, p.nickname, p.live, p.today, p.yesterday, p.week, p.month, p.person_id = auth.uid()
    from placed p
    where not public.is_unseen(p.person_id)
    order by p.place, p.nickname;
end $$;
