-- Ask AI chat: each answer remembers the dashboard card it was asked on, so
-- reopening a card's chat shows that card's conversation. Answers saved before
-- this have no card; they are still reused as saved answers.
alter table public.ai_answers
  add column if not exists widget_id text check (char_length(widget_id) <= 100);
create index if not exists ai_answers_card on public.ai_answers (owner_id, client_id, widget_id, created_at desc);
