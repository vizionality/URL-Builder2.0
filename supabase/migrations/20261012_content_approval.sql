-- Content approval: drafts are sent for approval, approved (or sent back with
-- changes requested) by someone allowed to approve, then marked as posted.
--
--   content_drafts gains the review states: draft, in_review (waiting for
--     approval), changes_requested, approved and posted, with who sent it and
--     when, the notes, who reviewed it, and when and where it was posted.
--   content_draft_events: each step of a draft's history (saved, edited, sent
--     for approval, withdrawn, approved, changes requested, approval taken
--     back, posted, posted undone), with who, when and the note.
--   team_members.can_approve_content: admins turn it on for anyone allowed
--     to approve drafts. Admins and the account owner can always approve.
--
-- RLS enabled with no policies: server-only access via the service role.
alter table public.content_drafts
  add column if not exists submitted_by text,
  add column if not exists submitted_by_id uuid references auth.users (id) on delete set null,
  add column if not exists submitted_at timestamptz,
  add column if not exists submit_note text check (char_length(submit_note) <= 1000),
  add column if not exists reviewed_by text,
  add column if not exists reviewed_at timestamptz,
  add column if not exists review_note text check (char_length(review_note) <= 1000),
  add column if not exists posted_by text,
  add column if not exists posted_at timestamptz,
  add column if not exists post_url text check (char_length(post_url) <= 2000);

-- The status checks from 20261011_content.sql only knew draft and approved.
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.content_drafts'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%status%'
  loop
    execute format('alter table public.content_drafts drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.content_drafts
  add constraint content_drafts_status_check
    check (status in ('draft', 'in_review', 'changes_requested', 'approved', 'posted')),
  add constraint content_drafts_approved_check
    check ((status in ('approved', 'posted')) = (approved_at is not null)),
  add constraint content_drafts_posted_check
    check ((status = 'posted') = (posted_at is not null));

-- What needs someone's attention (waiting, sent back, ready to post).
create index if not exists content_drafts_review on public.content_drafts (owner_id, status)
  where status in ('in_review', 'changes_requested', 'approved');

create table if not exists public.content_draft_events (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  draft_id uuid not null references public.content_drafts (id) on delete cascade,
  kind text not null check (kind in (
    'saved', 'edited', 'submitted', 'withdrawn', 'approved', 'changes_requested', 'approval_removed', 'posted', 'unposted'
  )),
  note text check (char_length(note) <= 1000),
  by_email text,
  by_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists content_draft_events_draft on public.content_draft_events (draft_id, created_at);

alter table public.content_draft_events enable row level security;

-- Who may approve drafts (team members; skipped if there's no team table).
do $$
begin
  if to_regclass('public.team_members') is not null then
    alter table public.team_members add column if not exists can_approve_content boolean not null default false;
  end if;
end $$;
