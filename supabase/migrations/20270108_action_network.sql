-- Action Network form submissions: a client's form submissions, petition
-- signatures, letter campaign outreaches and survey responses from its API
-- (read-only), alongside Engaging Networks and EveryAction. Lets Action
-- Network be a connection, a key request link's platform and a form
-- submissions source.
do $$
declare r record;
begin
  for r in
    select conname, conrelid::regclass as tbl
    from pg_constraint
    where contype = 'c'
      and conrelid in ('public.donation_connections'::regclass, 'public.donation_key_requests'::regclass, 'public.form_submissions'::regclass)
      and (pg_get_constraintdef(oid) like '%''givebutter''%' or pg_get_constraintdef(oid) like '%source = ANY%engagingnetworks%')
  loop
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
  end loop;
end $$;

alter table public.donation_connections
  add constraint donation_connections_platform_check check (platform in ('givebutter', 'donorbox', 'bloomerang', 'engagingnetworks', 'everyaction', 'actionnetwork'));
alter table public.donation_key_requests
  add constraint donation_key_requests_platform_check check (platform in ('givebutter', 'donorbox', 'bloomerang', 'engagingnetworks', 'everyaction', 'actionnetwork'));
alter table public.form_submissions
  add constraint form_submissions_source_check check (source in ('engagingnetworks', 'everyaction', 'actionnetwork'));
