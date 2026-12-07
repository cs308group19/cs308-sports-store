-- A deleted customer's support requests go with the account. "set null" could never work:
-- support_conversations_owner_present needs a customer or a guest token, and a customer's
-- request has no guest token.
alter table public.support_conversations
  drop constraint support_conversations_customer_id_fkey,
  add constraint support_conversations_customer_id_fkey
    foreign key (customer_id) references public.profiles (id) on delete cascade;
