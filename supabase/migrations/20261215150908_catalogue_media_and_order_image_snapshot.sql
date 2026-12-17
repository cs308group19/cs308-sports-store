-- Catalogue media storage & order-item image snapshots.
--
-- 1. public.product_images stores uploaded product photos and their pre-rendered
--    WebP variants (thumb/card/full). products.image_url mirrors the primary photo's
--    full_url; when NULL, the frontend falls back to built-in model photos.
-- 2. public.categories gains optional image_url, image_card_url, and image_storage_key
--    columns; when NULL, the frontend falls back to /images/category-<slug>.webp.
-- 3. public.order_items gains product_image_url to snapshot the purchased product's
--    photo at checkout time so later edits never alter historical orders.

create table public.product_images (
  id bigint generated always as identity primary key,
  product_id bigint not null
    references public.products (id) on delete cascade,
  storage_key text not null,
  thumb_url text not null,
  card_url text not null,
  full_url text not null,
  alt_text text,
  sort_order integer not null default 0,
  is_primary boolean not null default false,
  width integer not null,
  height integer not null,
  size_bytes integer not null,
  created_at timestamptz not null default now(),
  constraint product_images_storage_key_length
    check (char_length(btrim(storage_key)) between 1 and 255),
  constraint product_images_alt_text_length
    check (alt_text is null or char_length(alt_text) <= 200),
  constraint product_images_sort_order_non_negative
    check (sort_order >= 0),
  constraint product_images_dimensions_positive
    check (width > 0 and height > 0),
  constraint product_images_size_positive
    check (size_bytes > 0 and size_bytes <= 10485760)
);

create index product_images_product_id_idx
  on public.product_images (product_id, sort_order, id);

create unique index product_images_one_primary_idx
  on public.product_images (product_id)
  where is_primary = true;

alter table public.categories
  add column image_url text,
  add column image_card_url text,
  add column image_storage_key text;

alter table public.order_items
  add column product_image_url text;

-- Same access rules as every other store table: only the backend accesses it.
alter table public.product_images enable row level security;

revoke all on table public.product_images
  from anon, authenticated, public;

revoke all on sequence public.product_images_id_seq
  from anon, authenticated, public;
