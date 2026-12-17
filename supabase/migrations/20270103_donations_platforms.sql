-- Donations: Donorbox and Bloomerang join Givebutter as platforms a client can
-- connect (read-only, nightly). Widens the platform and source checks on the
-- three donations tables; nothing else changes. A Donorbox connection's
-- key_encrypted holds the login email and the API key together, encrypted.
do $$
declare r record;
begin
  for r in
    select conname, conrelid::regclass as tbl
    from pg_constraint
    where contype = 'c'
      and conrelid in ('public.donation_connections'::regclass, 'public.donations'::regclass, 'public.donation_key_requests'::regclass)
      and pg_get_constraintdef(oid) like '%''givebutter''%'
  loop
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
  end loop;
end $$;

alter table public.donation_connections
  add constraint donation_connections_platform_check check (platform in ('givebutter', 'donorbox', 'bloomerang'));
alter table public.donations
  add constraint donations_source_check check (source in ('givebutter', 'donorbox', 'bloomerang', 'csv'));
alter table public.donation_key_requests
  add constraint donation_key_requests_platform_check check (platform in ('givebutter', 'donorbox', 'bloomerang'));
