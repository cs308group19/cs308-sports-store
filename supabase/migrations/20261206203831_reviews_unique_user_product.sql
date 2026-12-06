-- SCRUM-122: A customer can have at most one review per product across all purchases.
-- Run the duplicate check and schema changes together, including in migration runners
-- that execute each SQL statement separately.
do $$
begin
  lock table public.reviews in access exclusive mode;

  if exists (
    select 1
    from public.reviews
    group by user_id, product_id
    having count(*) > 1
  ) then
    raise exception 'Multiple reviews exist for the same customer and product.'
      using hint = 'Reconcile duplicate (user_id, product_id) rows and recalculate product rating totals before applying this migration.';
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'reviews_unique_user_product'
      and conrelid = 'public.reviews'::regclass
  ) then
    alter table public.reviews
      add constraint reviews_unique_user_product unique (user_id, product_id);
  end if;

  alter table public.reviews
    drop constraint if exists reviews_unique_order_item;

  drop index if exists public.reviews_user_id_idx;
  create index if not exists reviews_order_item_id_idx
    on public.reviews (order_item_id);
end;
$$;
