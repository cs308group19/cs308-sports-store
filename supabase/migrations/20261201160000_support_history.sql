-- SCRUM-116: support request history and guests.
--
-- 1. Opening the private link in an email gives that browser its own token. The
--    token in support_conversations.guest_token stays valid, so the browser that
--    created the request is not locked out. Only hashes are stored, as before.
-- 2. When the last "an agent replied" email went out, so a request gets at most
--    one every 15 minutes, also across restarts.
-- 3. The agents' history lists every request, newest first.

create table public.support_guest_tokens (
  id bigserial primary key,
  conversation_id bigint not null
    references public.support_conversations (id) on delete cascade,
  token_hash text not null,
  created_at timestamptz not null default now(),
  constraint support_guest_tokens_token_hash_unique unique (token_hash)
);

create index support_guest_tokens_conversation_id_idx
  on public.support_guest_tokens (conversation_id);

alter table public.support_conversations
  add column agent_reply_emailed_at timestamptz;

create index support_conversations_created_at_idx
  on public.support_conversations (created_at desc, id desc);

-- Same access rules as every other store table: only the backend reads it.
alter table public.support_guest_tokens enable row level security;

revoke all on table public.support_guest_tokens
  from anon, authenticated, public;

revoke all on sequence public.support_guest_tokens_id_seq
  from anon, authenticated, public;
