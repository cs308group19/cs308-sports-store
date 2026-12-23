# SCRUM-51 · Concurrency & Data Consistency (Requirement 18)

RALLY enforces concurrency safety in PostgreSQL rather than in-memory locks, so simultaneous requests across browser tabs, multiple customers, or multiple backend instances serialize cleanly without overselling, duplicate writes, lost updates, or deadlocks.

## Concurrency mechanisms by workflow

| Workflow | Entrypoint / Service | PostgreSQL mechanism | Losing / conflicting request |
|---|---|---|---|
| **Checkout & stock deduction** | `POST /api/me/checkout` (`CheckoutService.placeOrder`) | Locks the customer’s `carts` row `FOR UPDATE`, reads items ordered by `product_id ASC`, and runs a conditional `UPDATE public.products SET stock_quantity = stock_quantity - qty, popularity = popularity + qty WHERE id = $1 AND is_active AND stock_quantity >= qty` per line in one transaction. Also checks `reviewedCart` quantities/prices/total before committing and relies on `products_stock_quantity_non_negative` (`CHECK (stock_quantity >= 0)`). Any failure rolls back every earlier line. | `409 Conflict` (stock exhausted or cart/price changed); cart, stock and order rows stay untouched; frontend auto-refreshes cart. |
| **Cart edits & guest merge** | `POST/PATCH/DELETE /api/cart/*`, `POST /api/me/cart/merge` (`PrismaCartStore`) | Locks the `carts` row (`INSERT … ON CONFLICT DO UPDATE` / `SELECT … FOR UPDATE`). Merges always lock `guest_cart` first and `user_cart` second so two simultaneous merges copy the guest cart once and never deadlock. | Serialized cleanly (`200`/`201`); a second merge finds the guest cart empty and copies nothing. |
| **Product manager stock changes** | `PATCH /api/staff/products/:id/stock` (`CatalogueAdminService.changeStock`) | Single atomic conditional `UPDATE public.products SET stock_quantity = stock_quantity + $delta WHERE id = $1 AND is_active AND stock_quantity BETWEEN …` (and no sized variants). Serializes against concurrent stock edits and checkouts on the same product row. | `409 Conflict` if stock would drop below `0`, exceed `INT4` max, or the product is archived. |
| **Product / category creation & archiving** | `POST/DELETE /api/staff/products`, `POST/DELETE /api/staff/categories` (`CatalogueAdminService`) | `createProduct` locks the target `categories` row `FOR SHARE`; `archiveCategory` locks it `FOR UPDATE` and verifies zero active products. `archiveProduct` updates `is_active = false` on the product row, serializing with checkout. Unique indexes on `products.sku`, `products.serial_number`, `categories.name`, and `categories.slug` map `P2002` to `409`. | `409 Conflict` (cannot archive a category with active products, add to an archived category, or insert duplicate identifiers). |
| **Bulk pricing & wishlist notifications** | `PATCH /api/staff/pricing/:id`, `POST /api/staff/pricing/discount`, `PUT/DELETE /api/me/wishlist/*` (`PricingService`, `WishlistService`) | `PricingService.write` sorts target product IDs ascending and locks them with `SELECT id FROM public.products WHERE id IN (…) ORDER BY id FOR NO KEY UPDATE` before `updateMany`. `WishlistService` locks product rows with `ORDER BY id FOR SHARE`. The `products_notify_wishlist_discount` trigger writes notices inside the same transaction, and email dispatch queries only notices created by the current transaction (`xmin = pg_current_xact_id()::xid` and `created_at = transaction_timestamp()`). | Serialized cleanly (`200`); zero deadlocks with checkout or wishlist edits; no torn multi-product discount rates; no duplicate emails. |
| **Delivery progression** | `PATCH /api/staff/deliveries/:id` (`DeliveriesService.updateStatus`) | Locks the parent `orders` row `FOR UPDATE`, re-reads the delivery status under the lock, runs a conditional `UPDATE public.deliveries … WHERE id = $1 AND status = $expected`, and recomputes `orders.status` from all sibling deliveries in the same transaction. (Cancel and return/refund flows share the same `orders FOR UPDATE` lock.) | `409 Conflict` for duplicate/stale transitions; simultaneous deliveries of two items of one order still advance the order to `delivered`. |
| **Reviews & moderation** | `POST /api/me/reviews`, `PATCH /api/staff/reviews/:id` (`ReviewsService`) | Locks `products` row `FOR NO KEY UPDATE` before inserting/updating the review and recomputing `average_rating` / `review_count`, backed by `UNIQUE (user_id, product_id)`. Moderation uses a conditional `UPDATE … WHERE id = $1 AND comment_status = 'pending'`. | `409 Conflict` on duplicate rating or second moderation decision; product aggregates remain exact. |
| **Live support queue & uploads** | `SupportService`, `SupportAgentService`, `SupportRepository`, `SupportLinkingService` | Locks `profiles` row `FOR NO KEY UPDATE` for per-customer open-request limits (backed by partial unique index). Every status transition (`waiting` → `active` → `resolved` → `closed`) is a conditional `UPDATE … WHERE status = $from` plus an audit event in one transaction, with retry on `StaleConversation` (`max 3`). | `409 Conflict` for losing claim/status race; attachments racing closure never attach to a closed conversation. |
| **Catalogue photo gallery** | `CatalogueMediaService` | Locks the parent `products` or `categories` row `FOR UPDATE` before checking the 10-image cap, updating primary flags, and syncing `products.image_url`. Orphaned files are cleaned up on rollback. | `400 Bad Request` once the 10th gallery slot is taken. |
| **Account registration** | `POST /api/auth/register` (`UsersService`) | `profiles.email` unique constraint (`P2002`) plus Auth user rollback if profile creation or confirmation email fails. | `409 Conflict` for the rival registration; no orphan Auth user left behind. |

## Deadlock prevention & short transactions

- **Consistent lock ordering (acyclic graph):**
  - Multi-row `products` transactions (`CheckoutService`, `PricingService`, `WishlistService`, and stock restoration) always lock `products` rows in **strictly ascending `id` order**, preventing `40P01` deadlocks even when carts or bulk discount payloads supply IDs in opposite orders or physical heap order differs from ID order.
  - Cart merges always lock `guest_cart` → `user_cart`.
  - Checkout always locks `user_cart` → `products (id ASC)`.
  - Category archiving / product creation lock `categories` first and never invert against `products`.
  - Order lifecycle updates lock `orders` first (`FOR UPDATE`).
  - Cancel, return request, refund approve/reject and review submit lock the `orders` row first, then `products` in ascending id.
- **No slow I/O inside locks:** Card validation (`mockPaymentCardDetails`), image processing/uploads (`sharp`, storage), and SMTP emails (invoices, wishlist discounts, support replies) execute **outside** database transactions—never holding row locks over network calls.
- **Explicit lock-wait budgets:** Contended transactions (`checkout`, `cart`, `pricing`, `wishlist`, `catalogue-admin`, `deliveries`, `reviews`, `support`) configure `{ maxWait: 10_000, timeout: 15_000 }` so queued requests wait cleanly instead of failing prematurely.

## Live demo walkthrough (TA test: two buyers for the last item)

Run against a local store seeded with `seed:demo`, `seed:catalogue`, and `seed:demo-data` (which creates `casey@rally.store`; alternatively, register a second customer account):

1. **Set stock to 1:** Sign in as the product manager (`product@rally.store`), open **Products & media → Products & stock**, pick a product (or adjust an existing one) so its stock is exactly **`1`**.
2. **Prepare two customers in two separate browser sessions** (e.g., regular window + incognito window):
   - Window A: sign in as Customer 1 (e.g., `jamie@rally.store`), add **`1`** unit of that product to cart, proceed to **Checkout**, and fill valid mock card + address details.
   - Window B: sign in as Customer 2 (e.g., `casey@rally.store`), add **`1`** unit of the same product to cart, proceed to **Checkout**, and fill valid mock card + address details.
3. **Click _Place order_ in both windows at the same time:**
   - **Expected winner:** Receives `201 Created`, sees the order confirmation + invoice, cart becomes empty, and the order appears in **My orders**.
   - **Expected loser:** Receives `409 Conflict` (`An item in your cart is no longer available in the requested quantity. Review your updated cart before trying again.`), no order/payment/invoice is created, and the cart refreshes showing `0` available stock.
   - **Product page & PM view:** Stock is strictly **`0`** (sold out), never negative, and only **1** delivery row exists for that product.

*(If the TA wants to verify millisecond-exact overlap beyond manual clicking, run the automated PostgreSQL suite below, whose lock-barrier tests pause competing requests behind a real `FOR UPDATE` row lock via `pg_stat_activity` and release them simultaneously.)*

## Automated verification against real PostgreSQL

The race conditions above are verified against a disposable local **PostgreSQL 17** instance with all migrations applied in `backend/test/database.integration.mjs`. Lock-barrier tests (marked below with `whileRowIsLocked`) pause competing requests on a real row lock before releasing them together, while the remaining race tests fire concurrent requests with `Promise.all`:

- **2 buyers racing for stock = 1** (`Promise.all`, `[201, 409]`, stock = 0, 1 invoice email)
- **5 buyers racing for stock = 2** (`whileRowIsLocked`, `[201, 201, 409, 409, 409]`, stock = 0, 2 orders, 3 carts preserved)
- **Same customer double-submitting checkout** (`Promise.all`, `[201, 409]`, 1 order)
- **Opposite-order multi-item checkouts (`[A, B]` vs `[B, A]`)** (`whileRowIsLocked`, both succeed without deadlock when stock suffices; partial shortage rolls back earlier line completely)
- **Bulk pricing discount (`[B, A]` with reversed physical heap order) vs multi-item checkout (`[A, B]`) & overlapping reversed bulk discounts** (`whileRowIsLocked`, zero deadlocks, reviewed-price `409` rollback, no torn discount rates)
- **Checkout vs product manager taking last stock** and **checkout vs archiving product** (`whileRowIsLocked`)
- **Checkout vs concurrent cart edit from another tab** (`whileRowIsLocked`, serialized on `carts` row)
- **Two managers taking stock simultaneously** (`Promise.all`, never below 0), **archiving category vs adding product** (`whileRowIsLocked`), and **concurrent duplicate SKU / serial / category creation** (`Promise.all`, `[201, 409]`)
- **Concurrent delivery transitions** (`Promise.all`, `[200, 409]` on same delivery; parallel delivery of 2 sibling items completes the order)
- **Concurrent product reviews & comment moderation**, **concurrent wishlist edits vs discount**, **concurrent gallery uploads for the 10th slot**, and **live support queue/claim/reopen/close/upload races** (using `whileRowIsLocked` for support claim/upload races and `Promise.all` for the rest)

To reproduce locally with Docker:

```sh
docker run -d --name rally-test-db -e POSTGRES_PASSWORD=rally_test_only \
  -p 127.0.0.1:55432:5432 public.ecr.aws/supabase/postgres:17.11.0.004
docker exec rally-test-db psql -U supabase_admin -h 127.0.0.1 -d postgres \
  -c "create database rally_test_concurrency"

cd backend
npm run lint
npm test
npm run test:e2e
RALLY_DATABASE_TEST_URL=postgresql://supabase_admin:rally_test_only@127.0.0.1:55432/rally_test_concurrency \
  npm run test:database

docker rm -f rally-test-db
```
