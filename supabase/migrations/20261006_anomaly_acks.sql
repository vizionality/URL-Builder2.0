-- Anomalies tab on the Signals page: which alerts someone has acknowledged.
--
-- The alerts themselves are computed on read from GA4 and the synced Google
-- Ads data and never stored; this table only remembers that a person saw one,
-- so it stops showing as open. anomaly_id names the alert (its kind, what it
-- is about and the day it started), e.g. "ads_overspend:1234567890:987:2026-12-08".
-- GA4 level shifts also mark their indicator_signals rows acknowledged.
-- Rows older than 180 days are deleted by the app.
--
-- RLS enabled with no policies: server-only access via the service role.
create table if not exists public.anomaly_acks (
  owner_id uuid not null references auth.users (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  anomaly_id text not null check (char_length(anomaly_id) <= 200),
  acknowledged_at timestamptz not null default now(),
  acknowledged_by text,
  primary key (owner_id, client_id, anomaly_id)
);
alter table public.anomaly_acks enable row level security;
