-- Ask AI on dashboard cards: every answer Claude gave, per client.
--
-- The same card metric, dates, filters and question is answered from here at
-- no cost (cache_key). Each row records the tokens and what the call cost, so
-- the app can hold each account to its monthly AI budget. Rows that cost
-- money without an answer (Claude declined, or ran out of room) are kept with
-- that status so the budget still counts them.
--
-- RLS enabled with no policies: server-only access via the service role.
create table if not exists public.ai_answers (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  parent_id uuid references public.ai_answers (id) on delete set null,
  cache_key text not null check (char_length(cache_key) <= 200),
  metric text not null check (char_length(metric) <= 40),
  start_date date not null,
  end_date date not null,
  filters text not null default '' check (char_length(filters) <= 2000),
  question text check (char_length(question) <= 500),
  answer text not null default '',
  status text not null default 'ok' check (status in ('ok', 'refused', 'cut')),
  model text not null,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cost_usd numeric(10, 6) not null default 0,
  asked_by text,
  created_at timestamptz not null default now()
);
create index if not exists ai_answers_lookup on public.ai_answers (owner_id, client_id, cache_key, created_at desc);
create index if not exists ai_answers_period on public.ai_answers (owner_id, client_id, metric, start_date, end_date, created_at desc);
create index if not exists ai_answers_month on public.ai_answers (owner_id, created_at);
alter table public.ai_answers enable row level security;
