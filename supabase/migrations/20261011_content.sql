-- Content: on-brand LinkedIn and Facebook posts drafted with Claude, per client.
--
--   content_voices: each client's brand voice (messaging pillars, tone, words
--     to avoid, hashtags, a sample post, and who the posts are from).
--   content_generations: every time Claude wrote drafts, with the drafts and
--     what the call cost. It counts toward the account's monthly AI budget,
--     together with Ask AI. Calls that cost money without drafts (Claude
--     declined, or ran out of room) are kept with that status so the budget
--     still counts them.
--   content_drafts: drafts the team saved, edited and (optionally) approved.
--     The post text keeps {{link}} where its tagged link goes; utm_content is
--     the draft's own tag, so its visits can be told apart later.
--
-- RLS enabled with no policies: server-only access via the service role.
create table if not exists public.content_voices (
  client_id uuid primary key references public.clients (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade,
  pillars text[] not null default '{}' check (cardinality(pillars) <= 8),
  tone text not null default '' check (char_length(tone) <= 1000),
  avoid text[] not null default '{}' check (cardinality(avoid) <= 40),
  hashtags text[] not null default '{}' check (cardinality(hashtags) <= 10),
  sample_post text not null default '' check (char_length(sample_post) <= 3000),
  author_name text not null default '' check (char_length(author_name) <= 80),
  author_headline text not null default '' check (char_length(author_headline) <= 120),
  updated_by text,
  updated_at timestamptz not null default now()
);
create index if not exists content_voices_owner on public.content_voices (owner_id);

create table if not exists public.content_generations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  -- Who asked (a team member works in the owner's account).
  user_id uuid references auth.users (id) on delete set null,
  platform text not null check (platform in ('linkedin', 'facebook')),
  topic text not null check (char_length(topic) between 1 and 500),
  link_url text check (char_length(link_url) <= 2000),
  campaign text check (char_length(campaign) <= 100),
  drafts jsonb not null default '[]'::jsonb,
  status text not null default 'ok' check (status in ('ok', 'refused', 'cut')),
  model text not null,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cost_usd numeric(10, 6) not null default 0,
  created_by text,
  created_at timestamptz not null default now()
);
create index if not exists content_generations_mine on public.content_generations (owner_id, client_id, user_id, created_at desc);
create index if not exists content_generations_month on public.content_generations (owner_id, created_at);

create table if not exists public.content_drafts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  generation_id uuid references public.content_generations (id) on delete set null,
  platform text not null check (platform in ('linkedin', 'facebook')),
  topic text not null default '' check (char_length(topic) <= 500),
  angle text not null default '' check (char_length(angle) <= 80),
  body text not null check (char_length(body) between 1 and 10000),
  pillars text[] not null default '{}' check (cardinality(pillars) <= 8),
  link_url text check (char_length(link_url) <= 2000),
  utm_campaign text check (char_length(utm_campaign) <= 100),
  utm_content text not null check (char_length(utm_content) between 1 and 100),
  status text not null default 'draft' check (status in ('draft', 'approved')),
  created_by text,
  created_at timestamptz not null default now(),
  updated_by text,
  updated_at timestamptz not null default now(),
  approved_by text,
  approved_at timestamptz,
  check ((status = 'approved') = (approved_at is not null))
);
create unique index if not exists content_drafts_utm_content on public.content_drafts (client_id, utm_content);
create index if not exists content_drafts_list on public.content_drafts (owner_id, client_id, updated_at desc);

alter table public.content_voices enable row level security;
alter table public.content_generations enable row level security;
alter table public.content_drafts enable row level security;
