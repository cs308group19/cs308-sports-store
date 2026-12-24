-- SCRUM-52. A saved product that got dearer must not send a "discount" notice. Going from 30% to
-- 10% off used to send one, and so did a bigger discount on a much higher list price. The notice
-- (and the email that follows it) now goes out only when the discounted price is lower than what
-- the product cost before the change. A product that comes back into the catalogue on sale still
-- counts.
create or replace function public.notify_wishlist_discount()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  old_price numeric := round(old.price * (100 - old.discount_rate) / 100, 2);
  new_price numeric := round(new.price * (100 - new.discount_rate) / 100, 2);
begin
  if new_price >= new.price or (old.is_active and new_price >= old_price) then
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
