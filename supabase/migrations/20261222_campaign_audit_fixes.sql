-- Campaign Audit fixes: each change an admin made from the Campaign Audit page
-- after clicking Fix and confirming (a campaign's location option to Presence,
-- or its missing tracking template to the client's expected one), with the
-- value it replaced, so Undo can put that back. Who and when for both.
-- RLS enabled with no policies: server-only access via the service role
-- (only lib/google-ads-store.ts queries it). Until this runs, the page shows
-- no Fix buttons.
create table if not exists public.google_ads_audit_fixes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  customer_id text not null,
  campaign_id text not null,
  campaign_name text,
  kind text not null check (kind in ('presence', 'tracking')),
  from_value text not null default '',
  to_value text not null,
  status text not null default 'applied' check (status in ('applied', 'undone')),
  applied_by uuid,
  applied_by_email text,
  applied_at timestamptz not null default now(),
  undone_by_email text,
  undone_at timestamptz,
  foreign key (owner_id, customer_id) references public.google_ads_accounts (owner_id, customer_id) on delete cascade
);
create index if not exists google_ads_audit_fixes_account on public.google_ads_audit_fixes (owner_id, customer_id, applied_at desc);
alter table public.google_ads_audit_fixes enable row level security;
