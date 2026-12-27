-- Checks who can read and change the website's address, then undoes everything.
begin;
create function pg_temp.fails(command text) returns void language plpgsql as $$
begin
  begin execute command; exception when others then return; end;
  raise exception 'Should have failed: %', command;
end $$;

do $$
declare who text; bad text; changed integer;
begin
  foreach bad in array array['https://example.com', 'example.com/', 'a@example.com', 'example.com:81', 'Example.com', 'localhost', '1.2.3.4', 'a b.com', '-a.com', 'a..com', '', E'example.com\n'] loop
    perform pg_temp.fails(format('update public.website set address = %L', bad));
  end loop;
  perform pg_temp.fails($q$insert into public.website (address) values ('example.com')$q$);
  perform pg_temp.fails($q$insert into public.website (id, address) values (false, 'example.com')$q$);
  update public.website set address = 'www.pocket-steps.co.uk';

  foreach who in array array['anon', 'authenticated'] loop
    perform set_config('role', who, true);
    assert (select address from public.website) = 'www.pocket-steps.co.uk', who || ' can''t read the address';
    perform pg_temp.fails($q$update public.website set address = 'example.com'$q$);
    perform pg_temp.fails($q$delete from public.website$q$);
    perform pg_temp.fails($q$truncate public.website$q$);
    perform set_config('role', 'none', true);
  end loop;
end $$;
rollback;
select 'All checks passed' as result;
