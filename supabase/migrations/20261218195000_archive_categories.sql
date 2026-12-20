-- SCRUM-36: product managers archive categories instead of deleting them.
--
-- An archived category leaves the shop's category list and takes no new products.
-- Its products keep their category_id, so past orders and reviews still point at a
-- real row. A category can only be archived once it has no active products.

alter table public.categories
  add column is_active boolean not null default true;
