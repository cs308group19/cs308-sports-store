begin;

-- products.discount_rate is the active percentage used by the catalogue and checkout.
-- A change and its notices commit together, including for the sales pricing workflow.
create function public.notify_wishlist_discount()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  old_price numeric := round(old.price * (100 - old.discount_rate) / 100, 2);
  new_price numeric := round(new.price * (100 - new.discount_rate) / 100, 2);
begin
  if new_price >= new.price then
    return new;
  end if;

  if old.is_active and old_price < old.price and
     (old_price = new_price or
      (old.discount_rate = new.discount_rate and new_price > old_price)) then
    return new;
  end if;

  insert into public.notifications (user_id, type, title, body, product_id)
  select
    saved.user_id,
    'discount',
    new.name,
    format('Discounted price when sent: $%s', new_price),
    new.id
  from public.wishlist_items as saved
  join public.profiles as recipient on recipient.id = saved.user_id
  where saved.product_id = new.id and recipient.role = 'customer';

  return new;
end;
$$;

revoke execute on function public.notify_wishlist_discount()
  from public, anon, authenticated;

create trigger products_notify_wishlist_discount
after update of price, discount_rate, is_active on public.products
for each row
when (
  new.is_active and new.discount_rate > 0 and (
    new.price is distinct from old.price or
    new.discount_rate is distinct from old.discount_rate or
    new.is_active is distinct from old.is_active
  )
)
execute function public.notify_wishlist_discount();

commit;
