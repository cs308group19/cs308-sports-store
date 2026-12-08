alter table public.order_items add column product_size text;

update public.order_items as item
set product_size = variant.size
from public.product_variants as variant
where item.variant_id = variant.id and item.product_id = variant.product_id;

-- Existing catalogue items retain their total stock. Assign more units to middle sizes.
with profiles(skus, sizes) as (
  values
    (array['RLY-RUN-001', 'RLY-RUN-004', 'RLY-RUN-005', 'RLY-BSK-001', 'RLY-GYM-004'],
     array['36','37','38','39','40','41','42']),
    (array['RLY-RUN-003', 'RLY-BSK-005', 'RLY-FTB-002', 'RLY-FTB-003', 'RLY-FTB-004',
           'RLY-SNK-001', 'RLY-SNK-002', 'RLY-SNK-003', 'RLY-SNK-004', 'RLY-SNK-005', 'RLY-SNK-006'],
     array['38','39','40','41','42','43','44','45','46']),
    (array['RLY-RUN-006', 'RLY-ACC-006'], array['XS','S','M','L','XL'])
), weighted as (
  select product.id, product.sku, product.stock_quantity, sizes.size, sizes.position,
         least(sizes.position, cardinality(profiles.sizes) - sizes.position + 1) as weight
  from public.products as product
  join profiles on product.sku = any(profiles.skus)
  cross join lateral unnest(profiles.sizes) with ordinality as sizes(size, position)
  where not exists (
    select 1 from public.product_variants as variant
    where variant.product_id = product.id and variant.size is not null
  )
), allocated as (
  select *,
         stock_quantity * sum(weight) over (partition by id order by position)
           / sum(weight) over (partition by id) as cumulative_stock
  from weighted
)
insert into public.product_variants (product_id, sku, size, stock_quantity)
select id, sku || '-SIZE-' || size, size,
       floor(cumulative_stock) - floor(lag(cumulative_stock, 1, 0::numeric)
         over (partition by id order by position))
from allocated;

update public.products as product
set stock_quantity = totals.stock
from (
  select product_id, sum(stock_quantity)::integer as stock
  from public.product_variants
  where size is not null
  group by product_id
) as totals
where product.id = totals.product_id and product.stock_quantity is distinct from totals.stock;

create function public.sync_product_size_stock()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  previous_product bigint;
  current_product bigint;
  affected_product bigint;
begin
  if tg_op <> 'INSERT' and old.size is not null then
    previous_product := old.product_id;
  end if;
  if tg_op <> 'DELETE' and new.size is not null then
    current_product := new.product_id;
  end if;

  -- Checkout and stock edits lock the product before changing its sizes.
  for affected_product in
    select id from public.products
    where id in (previous_product, current_product)
    order by id for no key update
  loop
    update public.products
    set stock_quantity = (
      select coalesce(sum(stock_quantity), 0)::integer
      from public.product_variants
      where product_id = affected_product and size is not null
    )
    where id = affected_product;
  end loop;
  return null;
end;
$$;

revoke execute on function public.sync_product_size_stock() from public, anon, authenticated;

create trigger product_variants_sync_product_stock
after insert or delete or update of stock_quantity, product_id, size on public.product_variants
for each row execute function public.sync_product_size_stock();
