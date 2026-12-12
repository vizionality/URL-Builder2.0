-- What AI calls without a table of their own cost (Campaign Creator's
-- initiative suggestions), so the account's monthly AI budget, shared with Ask
-- AI and Content, counts them too. One row per Claude call.
--
-- RLS enabled with no policies: server-only access via the service role.
create table if not exists public.ai_usage (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  -- Who asked (a team member acts on the owner's account).
  user_id uuid,
  feature text not null check (char_length(feature) <= 40),
  status text not null default 'ok' check (status in ('ok', 'refused', 'cut')),
  model text not null,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cost_usd numeric(10, 6) not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists ai_usage_month on public.ai_usage (owner_id, created_at);
alter table public.ai_usage enable row level security;
