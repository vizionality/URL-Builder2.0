-- Facts about each client's business (showrooms, brands, warranties, service
-- area, phone): Claude uses only these when it writes Content's posts and
-- Campaign Plans, and leaves a [placeholder] for anything else. Kept with the
-- client's brand voice in content_voices (one row per client; RLS enabled
-- with no policies, only lib/content-store.ts queries it).
alter table public.content_voices
  add column if not exists facts text not null default '' check (char_length(facts) <= 4000);
