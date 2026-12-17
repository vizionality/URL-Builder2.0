-- EveryAction (Bonterra) form submissions: a client's online form
-- submissions from its Changed Entity Export API (read-only), alongside
-- Engaging Networks. Lets EveryAction be a connection, a key request link's
-- platform and a form submissions source, and gives connections a place for
-- an export job still being prepared (EveryAction builds exports in the
-- background: the nightly sync starts a job and collects its file later).
do $$
declare r record;
begin
  for r in
    select conname, conrelid::regclass as tbl
    from pg_constraint
    where contype = 'c'
      and conrelid in ('public.donation_connections'::regclass, 'public.donation_key_requests'::regclass, 'public.form_submissions'::regclass)
      and (pg_get_constraintdef(oid) like '%''givebutter''%' or pg_get_constraintdef(oid) like '%(source = ''engagingnetworks''%' or pg_get_constraintdef(oid) like '%source = ANY%engagingnetworks%')
  loop
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
  end loop;
end $$;

alter table public.donation_connections
  add constraint donation_connections_platform_check check (platform in ('givebutter', 'donorbox', 'bloomerang', 'engagingnetworks', 'everyaction'));
alter table public.donation_key_requests
  add constraint donation_key_requests_platform_check check (platform in ('givebutter', 'donorbox', 'bloomerang', 'engagingnetworks', 'everyaction'));
alter table public.form_submissions
  add constraint form_submissions_source_check check (source in ('engagingnetworks', 'everyaction'));

-- The export job a connection is waiting on: its ID and the time its window starts.
alter table public.donation_connections
  add column if not exists pending_job text check (char_length(pending_job) <= 100);
