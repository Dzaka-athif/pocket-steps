-- Where the website is, so it can move without a new version of the iPhone app.
-- Change it in Table Editor > website. Everyone can read it, and nobody can change it from outside.

create table public.website (
  -- Only ever one row.
  id boolean primary key default true check (id),
  address text not null,
  constraint "Write it like example.com, without https:// or a slash"
    check (length(address) <= 253 and address ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$')
);
insert into public.website (address) values ('pocket-steps.vercel.app');

alter table public.website enable row level security;
revoke all on public.website from anon, authenticated;
grant select on public.website to anon, authenticated;
create policy "Everyone can read the address" on public.website for select to anon, authenticated using (true);
