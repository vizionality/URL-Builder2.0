-- Key request links (Donations): an admin makes a private link and sends it to
-- the client, who opens it without an account and pastes their donation
-- platform's API key. The key is checked with a read, saved encrypted in
-- donation_connections and never shown again; the link then stops working.
-- Only a SHA-256 hash of the link's token is kept, so the link itself is shown
-- once, when it's made. A link lasts 7 days, works once and can be cancelled;
-- making a new one cancels the client's earlier one for that platform.
-- RLS enabled with no policies: server-only access via the service role (only
-- lib/donations-store.ts queries it). Until this runs, the setup page says to run it.
create table if not exists public.donation_key_requests (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  client_id uuid not null references public.clients (id) on delete cascade,
  platform text not null check (platform in ('givebutter')),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  revoked_at timestamptz
);
create index if not exists donation_key_requests_client on public.donation_key_requests (owner_id, client_id, platform);
alter table public.donation_key_requests enable row level security;
