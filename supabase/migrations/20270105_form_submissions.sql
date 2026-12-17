-- Form submissions (nonprofit clients): petitions, letters to officials,
-- click-to-call, surveys, data capture forms, email sign-ups and e-cards from
-- the client's CRM (Engaging Networks first; `source` names it, and each CRM's
-- own form codes map to a shared `form_kind`, so more CRMs only widen the
-- source check). From Engaging Networks they are read nightly with the client's private token (read-only,
-- its Bulk Export API) and matched to campaigns by the UTM fields the page link
-- carried. Like donations, with as little supporter data as the features need:
-- never names, emails or addresses. supporter_key is a one-way code of the
-- supporter's email (HMAC-SHA256 with DONATIONS_KEY), so unique and new
-- supporters can be counted without keeping who they are.
-- RLS enabled with no policies: server-only access via the service role (only
-- lib/form-submissions-store.ts queries it). Also lets Engaging Networks be a
-- connection and a key request link's platform.
create table if not exists public.form_submissions (
  owner_id uuid not null,
  client_id uuid not null references public.clients (id) on delete cascade,
  source text not null check (source in ('engagingnetworks')),
  external_id text not null check (char_length(external_id) between 1 and 200),
  submitted_at timestamptz not null,
  -- The kind of form, the same across CRMs, and the CRM's own code for it
  -- (Engaging Networks: PET a petition, EMS an email sign-up, ...).
  form_kind text not null check (form_kind in ('petition', 'message', 'call', 'survey', 'signup', 'form', 'ecard', 'other')),
  form_type text not null check (form_type ~ '^[A-Za-z0-9_]{1,40}$'),
  page_id text check (char_length(page_id) <= 40),
  page_name text check (char_length(page_name) <= 300),
  supporter_key text check (supporter_key ~ '^[0-9a-f]{32}$'),
  -- The supporter's record was created the day they submitted.
  new_supporter boolean not null default false,
  appeal_code text check (char_length(appeal_code) <= 300),
  utm_source text check (char_length(utm_source) <= 300),
  utm_medium text check (char_length(utm_medium) <= 300),
  utm_campaign text check (char_length(utm_campaign) <= 300),
  utm_content text check (char_length(utm_content) <= 300),
  utm_term text check (char_length(utm_term) <= 300),
  updated_at timestamptz not null default now(),
  primary key (owner_id, client_id, source, external_id)
);
create index if not exists form_submissions_client_day on public.form_submissions (owner_id, client_id, submitted_at);
alter table public.form_submissions enable row level security;

do $$
declare r record;
begin
  for r in
    select conname, conrelid::regclass as tbl
    from pg_constraint
    where contype = 'c'
      and conrelid in ('public.donation_connections'::regclass, 'public.donation_key_requests'::regclass)
      and pg_get_constraintdef(oid) like '%''givebutter''%'
  loop
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
  end loop;
end $$;

alter table public.donation_connections
  add constraint donation_connections_platform_check check (platform in ('givebutter', 'donorbox', 'bloomerang', 'engagingnetworks'));
alter table public.donation_key_requests
  add constraint donation_key_requests_platform_check check (platform in ('givebutter', 'donorbox', 'bloomerang', 'engagingnetworks'));
