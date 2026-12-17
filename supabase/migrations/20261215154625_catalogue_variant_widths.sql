-- Older variants have no recorded width. Only advertise measured sizes in srcset.
alter table public.product_images
  add column thumb_width integer check (thumb_width > 0),
  add column card_width integer check (card_width > 0);

alter table public.categories
  add column image_card_width integer check (image_card_width > 0),
  add column image_width integer check (image_width > 0);
