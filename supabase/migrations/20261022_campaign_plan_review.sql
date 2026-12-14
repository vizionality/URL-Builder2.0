-- Campaign plans: client review. The team sends a plan to the client as a
-- numbered version (a copy without the team's notes or brief) through a review
-- link like the client portal's: a random token, an optional password, turned
-- off at any time. The client reads that version without an account, comments
-- on any part, suggests new wording for a line, and approves the plan or asks
-- for changes under the name they type. After an approval the team can send a
-- final version with the edits the client asked for, without a new approval.
--
-- RLS enabled with no policies: server-only access via the service role (only
-- lib/campaign-plan-store.ts and lib/campaign-plan-review-store.ts query these
-- tables). Nothing here is ever sent to an ad platform.

-- The review on each plan: the latest version sent (who sent it, when: they
-- hear about the client's answer), the latest version the client approved, and
-- the client's latest decision (their name as they typed it).
alter table public.campaign_plans
  add column if not exists sent_version integer check (sent_version is null or sent_version between 1 and 1000),
  add column if not exists sent_at timestamptz,
  add column if not exists sent_by text check (sent_by is null or char_length(sent_by) <= 320),
  add column if not exists sent_by_id uuid,
  add column if not exists approved_version integer check (approved_version is null or approved_version between 1 and 1000),
  add column if not exists decision text check (decision is null or decision in ('approved', 'changes_requested')),
  add column if not exists decided_version integer check (decided_version is null or decided_version between 1 and 1000),
  add column if not exists decided_by text check (decided_by is null or char_length(decided_by) <= 100),
  add column if not exists decided_at timestamptz;
create index if not exists campaign_plans_sender_idx on public.campaign_plans (owner_id, sent_by_id) where sent_by_id is not null;

-- The plan's steps gain: a version sent for review, a final version, the
-- client's decision (with the name they typed) and changes to the review link.
alter table public.campaign_plan_events drop constraint if exists campaign_plan_events_kind_check;
alter table public.campaign_plan_events
  add constraint campaign_plan_events_kind_check check (kind in ('created', 'status', 'sent', 'final', 'client', 'link'));
alter table public.campaign_plan_events
  add column if not exists version integer check (version is null or version between 1 and 1000),
  add column if not exists actor_name text check (actor_name is null or char_length(actor_name) <= 100);

-- Review links: one in use a plan at a time. last_opened_at moves at most
-- once an hour, when the review page loads the plan.
create table if not exists public.campaign_plan_links (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.campaign_plans (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade,
  token text not null unique check (token ~ '^[A-Za-z0-9_-]{20,64}$'),
  -- scrypt "salt:hash", never the password.
  password_hash text check (password_hash is null or char_length(password_hash) <= 300),
  created_by text check (created_by is null or char_length(created_by) <= 320),
  created_by_id uuid,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  last_opened_at timestamptz
);
create index if not exists campaign_plan_links_plan_idx on public.campaign_plan_links (plan_id);
create unique index if not exists campaign_plan_links_active_idx on public.campaign_plan_links (plan_id) where revoked_at is null;
create index if not exists campaign_plan_links_owner_idx on public.campaign_plan_links (owner_id);
alter table public.campaign_plan_links enable row level security;

-- Every version sent, as the client saw it (never changed): up to 100 a plan.
create table if not exists public.campaign_plan_versions (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.campaign_plans (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade,
  version integer not null check (version between 1 and 1000),
  kind text not null check (kind in ('review', 'final')),
  title text not null check (char_length(title) between 1 and 200),
  content jsonb not null check (jsonb_typeof(content) = 'object'),
  -- The team's message to the client with it.
  note text check (note is null or char_length(note) <= 2000),
  sent_by text check (sent_by is null or char_length(sent_by) <= 320),
  sent_by_id uuid,
  created_at timestamptz not null default now(),
  unique (plan_id, version)
);
create index if not exists campaign_plan_versions_owner_idx on public.campaign_plan_versions (owner_id);
alter table public.campaign_plan_versions enable row level security;

-- Comments: the client's (with the name they typed) and the team's replies,
-- one level deep. `target` is what it's about ("summary", "line:<id>", ...);
-- `context` and `quote` keep where it was and what it said then. A client's
-- comment on a line can carry new wording (`suggestion`) the team can apply.
-- Up to 1,000 a plan.
create table if not exists public.campaign_plan_comments (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.campaign_plans (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade,
  parent_id uuid references public.campaign_plan_comments (id) on delete cascade,
  version integer not null check (version between 1 and 1000),
  target text not null check (char_length(target) between 1 and 80),
  context text not null default '' check (char_length(context) <= 500),
  quote text not null default '' check (char_length(quote) <= 5000),
  body text not null default '' check (char_length(body) <= 2000),
  suggestion text check (suggestion is null or char_length(suggestion) between 1 and 5000),
  author_kind text not null check (author_kind in ('client', 'team')),
  author_name text not null check (char_length(author_name) between 1 and 320),
  -- A team member's user id (none for the client).
  author_id uuid,
  -- On a comment (not a reply): the client wrote last and the team hasn't answered.
  needs_team boolean not null default false,
  resolved_at timestamptz,
  resolved_by text check (resolved_by is null or char_length(resolved_by) <= 320),
  applied_at timestamptz,
  applied_by text check (applied_by is null or char_length(applied_by) <= 320),
  created_at timestamptz not null default now(),
  check (char_length(body) > 0 or suggestion is not null)
);
create index if not exists campaign_plan_comments_plan_idx on public.campaign_plan_comments (plan_id, created_at);
create index if not exists campaign_plan_comments_parent_idx on public.campaign_plan_comments (parent_id);
create index if not exists campaign_plan_comments_owner_idx on public.campaign_plan_comments (owner_id);
alter table public.campaign_plan_comments enable row level security;
