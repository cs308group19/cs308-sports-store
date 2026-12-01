-- SCRUM-47 and SCRUM-49: live support.
--
-- The conversation, message and attachment tables come from the store domain
-- schema. This adds what the status rules need: when a request was solved, when
-- it last got a message, and one event row for every status change.

alter table public.support_conversations
  add column resolved_at timestamptz,
  add column last_message_at timestamptz not null default now();

-- Rows that existed before these columns.
update public.support_conversations as conversation
set
  last_message_at = coalesce(
    (
      select max(message.created_at)
      from public.support_messages as message
      where message.conversation_id = conversation.id
    ),
    conversation.created_at
  ),
  resolved_at = case
    when conversation.status = 'resolved' then conversation.updated_at
  end;

-- Guest requests are linked to an account by email address.
create index support_conversations_guest_email_idx
  on public.support_conversations (guest_email);

-- A 'context' message is what the customer and Rally said before asking for a
-- person. The assistant is not a profile, so it has no sender.
alter table public.support_messages
  drop constraint support_messages_sender_type_valid,
  add constraint support_messages_sender_type_valid
    check (sender_type in ('customer', 'guest', 'agent', 'context'));

create table public.support_conversation_events (
  id bigserial primary key,
  conversation_id bigint not null
    references public.support_conversations (id) on delete cascade,
  -- Null on the first event, when the request is created.
  from_status public.conversation_status,
  to_status public.conversation_status not null,
  -- Null for guests and for the system.
  actor_id uuid references public.profiles (id) on delete set null,
  actor_type text not null,
  note text,
  created_at timestamptz not null default now(),
  constraint support_conversation_events_actor_type_valid
    check (actor_type in ('customer', 'guest', 'agent', 'system'))
);

create index support_conversation_events_conversation_id_idx
  on public.support_conversation_events (conversation_id, created_at);

-- Same access rules as every other store table: only the backend reads it.
alter table public.support_conversation_events enable row level security;

revoke all on table public.support_conversation_events
  from anon, authenticated, public;

revoke all on sequence public.support_conversation_events_id_seq
  from anon, authenticated, public;
