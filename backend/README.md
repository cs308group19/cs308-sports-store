# RALLY — Backend

NestJS API for the CS308 online store (Team 19). It verifies Supabase logins, enforces roles, and talks to the Supabase Postgres database through Prisma.

## What exists so far

- **Auth and profiles.** `POST /api/auth/register` requires `fullName`, `email` and `password`. It also accepts optional `taxId` and `homeAddress`. `GET /api/auth/me` returns both profile fields as `null` until set. `PATCH /api/auth/me` lets a signed-in customer update either or both fields using the same validation as registration and returns the updated profile.
- **Invoices (SCRUM-25, SCRUM-26).** `GET /api/me/invoices/:id` returns the signed-in customer's invoice, built from the records saved at order time. `GET /api/me/invoices/:id/pdf` returns the same invoice as a PDF download. Another customer's invoice, or one that does not exist, answers `404`. After checkout commits, `InvoicesService.sendInvoiceEmail(invoiceId)` emails the PDF and records `email_status` (`sent` or `failed`) on the invoice; it never throws.
- **Checkout (SCRUM-22, SCRUM-23, SCRUM-24).** `POST /api/me/checkout` accepts `deliveryRecipient`, `deliveryAddress`, `cardholderName`, `cardNumber`, `expiry` (`MM/YY`) and `cvv` as strings, plus `reviewedCart: { items: [{ productId, quantity, lineTotalCents }], totalCents }` from the checkout summary. The server uses its own prices and checks that the reviewed cart still matches. A signed-in customer receives `201 { orderId, orderNumber, invoiceId }` on approval, `400` for invalid checkout details or `409` for an empty or changed cart or insufficient stock. The simulated payment accepts card numbers of 13–19 digits that pass Luhn and contain more than one distinct digit, with a valid name, unexpired date and 3–4 digit CVV. Use fictional card details. The invoice is billed to the customer who pays, with the home address of the profile.
- **Concurrency & race safety (SCRUM-51).** Shared mutations (checkout stock deduction, cart edits/merges, bulk pricing, wishlist notices, catalogue stock/archiving, delivery transitions, reviews, live support, and gallery uploads) are serialized in PostgreSQL using row locks (`FOR UPDATE` / `FOR NO KEY UPDATE` / `FOR SHARE`), ascending `id` lock ordering to prevent deadlocks, atomic conditional updates, and `CHECK`/`UNIQUE` constraints. See [the concurrency & demo guide](test/concurrency.md).
- **First-order profile details (SCRUM-124).** Checkout also accepts `taxId`. A customer without a tax ID on file must supply one or receives `400` with `Enter your tax ID to place an order.` A successful order saves the supplied tax ID when the profile has none. Checkout accepts `homeAddress` too, for a customer who sends a gift and has no home address yet. While the profile has none, a successful order saves that address, or the delivery address when the recipient has the customer's own name. Someone else's address is never saved as the home address.
- **Rally, the shopping assistant (SCRUM-113).** `POST /api/assistant/chat` answers one chat message with Google Gemini, using the shop's own data. See [Rally](#rally-the-shopping-assistant) below.
- **Live support (SCRUM-47, SCRUM-49, SCRUM-48, SCRUM-50).** Customers and guests open a support request, support agents claim it from a queue, and both sides get live updates. Messages can carry files, and agents see a signed-in customer's account next to the chat. See [Live support](#live-support) below.
- Login happens in the browser against Supabase Auth. The browser then sends the access token to this API as `Authorization: Bearer <token>`.

## How authentication works

1. **Register** (`POST /api/auth/register`): the backend validates the request and creates an unconfirmed Supabase user and a **customer** profile. It then emails a one-time Supabase signup link through the store's SMTP server. The address becomes confirmed when the recipient opens the link and clicks **Confirm email**. If profile creation or email sending fails, the backend rolls back the account so the customer can retry. The endpoint rejects any request that supplies a `role`.
2. **Log in**: the browser calls Supabase `signInWithPassword` directly. Passwords never touch this API, and Supabase stores them hashed.
3. **Every other request**: `SupabaseJwtGuard` checks the token's signature against the project's public keys (JWKS), plus issuer, audience and expiry. It then loads the user's row from `profiles`. The **role is read from the database on every request**, so a role change applies immediately; the `user_role` claim inside the token is only a hint for the UI.
4. **Roles**: `@Roles(UserRole.sales_manager)` on a route lets only that role in (403 otherwise). Routes without it need any signed-in user. `@Public()` opens a route to guests (used by `/auth/register` and `/health`).
5. **Tax IDs** are encrypted with AES-256-GCM (`FIELD_ENCRYPTION_KEY`) before they are stored, and the database refuses a value that is not in the encrypted format.
6. **Invoices**: the name and address an invoice is billed to are encrypted the same way when checkout saves them. The invoice page, the PDF, the email and the managers' list decrypt them. They are encrypted and not hashed, because a hash cannot be turned back into the text of the invoice. Rows saved before this change stay readable until `npm run invoices:encrypt -- --apply` has run on that database.

## Setup

```bash
cd backend
npm install            # also generates the Prisma client
cp .env.example .env   # then fill it in (see below)
npm run start:dev      # http://localhost:3000/api
```

`.env` values:

| Variable | Where to get it |
|---|---|
| `SUPABASE_URL` | Supabase dashboard → Project Settings → API |
| `SUPABASE_SECRET_KEY` | same page, the **secret** key (`sb_secret_…`). Backend only, never in the frontend |
| `DATABASE_URL` | Dashboard → Connect → **Session pooler** string (works over IPv4), with the database password filled in |
| `FIELD_ENCRYPTION_KEY` | `openssl rand -base64 32`. Share it with the team through a safe channel and use the same key on every computer that uses the same database; with another key, or if it is lost, stored tax IDs and invoices cannot be read |
| `TRUST_PROXY` | Optional. Leave empty locally. When the API runs behind a reverse proxy or load balancer, set the number of proxy hops (usually `1`); otherwise every client shares the proxy's IP and one rate limit. `true` is refused because it would let clients fake their IP |
| `SUPABASE_JWT_SECRET` | Optional, legacy only. See step 4 below |
| `GEMINI_API_KEY` | Optional. A key from [Google AI Studio](https://aistudio.google.com/apikey) for Rally. Backend only: never in the frontend, never committed |
| `GEMINI_MODEL` | Optional, but Rally needs it together with the key. A cheap "flash" model with function calling, for example `gemini-3.5-flash-lite`. No model name is built into the code and names change often, so check [Google's current model list](https://ai.google.dev/gemini-api/docs/models) |
| `SUPPORT_PHONE`, `SUPPORT_EMAIL`, `SUPPORT_HOURS` | Optional. How a customer reaches a person; Rally and the chat widget show them. The defaults are placeholders (`+90 000 000 00 00`, `support@rally.store`, `weekdays 09:00–18:00`) |
| `SUPPORT_SCHEDULE` | Optional. When live support is open, as `weekdays HH:MM-HH:MM` with 1 = Monday, several ranges separated by `;`, for example `1-5 09:00-18:00;6 10:00-14:00`. Default `1-5 09:00-18:00`. The closing minute counts as closed. Keep it in step with the `SUPPORT_HOURS` text. A value that cannot be read stops the API at startup |
| `SUPPORT_TIMEZONE` | Optional. The IANA time zone of that schedule. Default `Europe/Istanbul` |
| `SUPPORT_LINK_SECRET` | **Required.** At least 32 characters (`openssl rand -base64 32`). Signs the private link in support emails. Use the same value wherever the API runs; changing it breaks links already sent |
| `APP_URL` | Optional locally (default `http://localhost:5173`), **set it in production**: the address of the store's pages, used for links in emails |
| `SUPPORT_UPLOAD_DIR` | Optional. The folder for files attached to support messages when `STORAGE_DRIVER=local`. Default `var/support-uploads`. See [Attached files](#attached-files) |
| `STORAGE_DRIVER` | Optional. Where uploaded media is stored: `local` (default for offline dev/tests) or `supabase`. See [Media storage](#media-storage) |
| `CATALOGUE_UPLOAD_DIR` | Optional. Local folder for processed product and category photos when `STORAGE_DRIVER=local`. Default `var/catalogue-uploads` |
| `SUPABASE_CATALOGUE_BUCKET` | Optional. Public Supabase Storage bucket for processed product and category WebP variants when `STORAGE_DRIVER=supabase`. Default `catalogue-media` |
| `SUPABASE_SUPPORT_BUCKET` | Optional. Private Supabase Storage bucket for live support message attachments when `STORAGE_DRIVER=supabase`. Default `support-attachments` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | SMTP settings for signup, invoice, and support emails. The default is a local [Mailpit](https://mailpit.axllent.org) (`localhost:1025`, no login, read the mail at http://localhost:8025). For [Ethereal](https://ethereal.email) put its test account here. Set both `SMTP_USER` and `SMTP_PASS` when authenticating. Never commit a real password |

The backend sets the PostgreSQL session time zone to `UTC` on every Prisma connection because the adapter reads `timestamptz` values as UTC and ignores their offsets. The database can keep its configured default time zone. Sales and invoice reports use `Europe/Istanbul` calendar dates, and support history uses `SUPPORT_TIMEZONE`, which defaults to `Europe/Istanbul`.

Use a direct PostgreSQL connection locally or the **Session pooler** URL above. Session pooling keeps the database session assigned to the connection, so its time zone setting persists. The UTC setup was verified against direct PostgreSQL locally. Hosted Session pooler behavior and transaction pooling are unverified.

### One-time Supabase dashboard settings

1. Authentication → Sign In / Providers → turn **"Allow new users to sign up" off**. Registration must go through this API; otherwise anyone could create accounts straight against Supabase and skip the validation.
2. Authentication → Password: minimum length 8, required characters "lowercase, uppercase letters and digits".
3. Authentication → Hooks → **Custom Access Token** → choose `public.custom_access_token_hook`.
4. Project Settings → **JWT Keys**: the project must sign tokens with **JWT signing keys** (asymmetric, published as a JWKS), which new projects do by default. An older project that still uses the **legacy JWT secret** signs with HS256, and every login fails with 401 "Invalid or expired token" (the API logs a warning saying so). Migrate the project to signing keys, or, as a stopgap, put the legacy secret in `SUPABASE_JWT_SECRET`.

To try a customer signup locally, start Mailpit and the frontend. Register with a test address, find the confirmation email at http://localhost:8025, and open its link. Click **Confirm email** to activate the account and enter the store.

### Database

The schema is in `../supabase/migrations/`; SQL owns the tables, checks, grants and RLS. `prisma/schema.prisma` mirrors the public tables: update it by hand after a schema change, then run `npm run prisma:generate`. Never use Prisma Migrate or `db push` on this schema. See the [database guide](../supabase/README.md), including how to run the tests against a real PostgreSQL.

## Wishlist discount emails

Single price edits and bulk discounts both use `PricingService.write`. The existing
PostgreSQL trigger determines when a discount generates a bell notification: only
when the discounted price is lower than the price before the change.
The pricing transaction collects just the new discount notices for its products,
using the transaction ID and the existing `created_at` default. After commit,
the server sends each saved product name and price to one recipient through the
shared SMTP transport. The pricing response does not wait for SMTP.

An accepted message sets `notifications.emailed_at`. A failed send leaves the
price and bell notification intact. There is no automatic replay of older notices.
The queue is in memory. A restart can interrupt delivery, and a missing timestamp
alone does not prove that a message was never accepted.

To check locally, use Mailpit and a disposable store. Have one of two customers
save a $29.99 product, then apply 25% off as a sales manager and save it again.
Expect one email for the customer who saved it, with the product name and $22.49.
A rolled-back bulk change should produce no email.

## Deliveries (product managers)

| Endpoint | What it does |
|---|---|
| `GET /api/staff/deliveries?status=` | Every delivery row with its order number, product name, checkout recipient (`deliveryRecipient`), and order invoice (`{ id, invoiceNumber }` or `null`). `status` is optional: `processing`, `in_transit` or `delivered` (anything else is 400). Open deliveries come first: processing, then in transit, then delivered, oldest first in each. |
| `PATCH /api/staff/deliveries/:id` `{ "status": "in_transit" }` | Moves one delivery forward. Returns `{ delivery, order }` with the new order status. |

Only product managers can use them (customers, sales managers and support agents get 403, guests 401).

- A status only moves forward: `processing` → `in_transit` → `delivered`, skipping a step is allowed. Going back, repeating the current status, `cancelled`, or touching a cancelled order is **409**; an unknown id is **404**; an invalid status or id is **400**.
- `delivered` sets `is_completed` and `delivered_at`.
- In the same transaction the order gets the status of its least advanced delivery row. When its last row is delivered the order becomes `delivered` and `orders.delivered_at` is set.
- The order row is locked (`SELECT ... FOR UPDATE`) at the start of the update, so two managers working on the same order take turns: one delivery cannot move twice, and an order whose two items are delivered at the same moment still ends up `delivered`. The delivery update is also conditional on the status that was read.
- Checkout creates the rows: one delivery per order item, status `processing`.

## Products, categories and stock (product managers)

| Endpoint | What it does |
|---|---|
| `GET /api/staff/products` | Every product, archived ones included (`isActive: false`), with its cost and stock. Active products first, then by name. |
| `POST /api/staff/products` | Adds a product. Required: `sku` (the store code, separate from the generated product ID), `name`, `model`, `serialNumber`, `description`, `categoryId`, `stock`, `price`, `warrantyStatus` (`active`, `expired` or `not_applicable`), `distributor`. Optional: `cost`, `warrantyTerm` (default `24 months`), `imageUrl`. |
| `PATCH /api/staff/products/:id/stock` `{ "change": -3 }` | Adds `change` to the stock; a negative change takes stock away. Returns the product. |
| `DELETE /api/staff/products/:id` | Archives the product: it leaves the shop, carts and the product page, but the row stays for orders, reviews and invoices. |
| `GET /api/staff/categories` | Every category, archived ones included, with its number of active products. |
| `POST /api/staff/categories` `{ "name": "Cycling", "description": "…" }` | Adds a category at the end of the shop's list. The slug is made from the name. |
| `DELETE /api/staff/categories/:id` | Archives the category: it leaves `GET /api/categories`, and `GET /api/products?category=` answers 404 for it. |

Only product managers can use them (customers, sales managers and support agents get 403, guests 401).

- Nothing is deleted. Archiving a product or category twice changes nothing.
- Apply `20261218195000_archive_categories.sql` before starting this version of the API. It marks existing categories active by default. Regenerate Prisma Client after pulling the schema.
- Stock changes use one conditional update. Removing more than the available stock, exceeding the integer limit, changing an archived product or trying to adjust the total for an item with sized variants returns **409**. Zero and fractional changes return **400**.
- The product and category lists use `Cache-Control: private, no-store` so manager data, including cost, stays out of HTTP caches.
- A new product's selling price must be at least `0.01`. Cost is optional and must be `0` or more when supplied. Both amounts allow up to two decimals. A SKU or serial number that is already used is **409**.
- A category can be archived only when it has no active products (**409** otherwise), and a new product cannot go into an archived category (**409**). Archiving locks the category row `FOR UPDATE` and adding a product locks it `FOR SHARE`, so a product cannot slip into a category while it is being archived.
- Category names are unique regardless of letter case, and two names that give the same slug (`Gym-Fitness`, `Gym Fitness`) clash too (**409**).

## Live support

A request is `waiting`, `active` (In progress), `resolved` or `closed`. Every change is a conditional update (`... WHERE status = <expected>`) plus one row in `support_conversation_events`, in one transaction. The rules are in `src/support/support.rules.ts`.

| From | To | Who | When |
|---|---|---|---|
| (new) | waiting | customer or guest | creates a request |
| waiting | active | support agent | claims it |
| active | waiting | the agent who has it | releases it |
| active | resolved | the agent who has it | solves it |
| resolved | waiting | customer or guest | replies within 7 days |
| resolved | closed | customer, guest or system | closes it, or 7 days pass |
| waiting, active | closed | customer or guest | cancels it |

There is no scheduled job: a request whose 7 days are over is closed the next time it is read or listed, with `closedAt` set to the end of the 7 days. Closed requests are read-only.

### Customers and guests

A signed-in **customer** sends `Authorization: Bearer <token>`. A **guest** sends `X-Support-Token: <token>`, up to 20 tokens comma separated. A signed-in staff member counts as a guest here, and so does a request with a bad or expired session. A request that is someone else's and one that does not exist both answer `404`.

| Endpoint | Body | Answers |
|---|---|---|
| `POST /api/support/conversations` | `{ message, name?, email?, rallyTranscript? }` | `201 { conversation, guestToken?, queuePosition, isOpenNow, nextOpenAt }`, or `200` with the caller's open request (the new message is **not** added to it) |
| `GET /api/support/conversations` | | `{ conversations, isOpenNow, nextOpenAt }`, newest first |
| `GET /api/support/conversations/:id` | | `{ conversation, messages, events, queuePosition, agentName, lastHandledBy, isOpenNow, nextOpenAt }` |
| `POST /api/support/conversations/:id/messages` | `{ message }`, or multipart with [files](#attached-files) | `201 { message, conversation, queuePosition, isOpenNow, nextOpenAt }`; reopens a solved request |
| `GET /api/support/attachments/:id` | | An attached file (streamed through the API). Also for support agents |
| `POST /api/support/attachments/:id/url` | `{ disposition?: "inline" \| "attachment" }` | `200 { url, expiresInSeconds }` (60 s signed URL under `STORAGE_DRIVER=supabase`, or `{ url: null, expiresInSeconds: null }` on local disk) |
| `POST /api/support/conversations/:id/close` | | `200`, the same shape as `GET :id` |
| `POST /api/support/conversations/:id/link` | `{ token }`, the `t` of an emailed link | `200 { guestToken }` (see [Guests and their emails](#guests-and-their-emails)) |
| `POST /api/me/support/link` | | Signed-in customers only. `200 { linked }`: moves this browser's guest requests to the account |
| `POST /api/support/stream-ticket` | `{ conversationId }` (agents: `{}`) | `200 { ticket, expiresInSeconds: 60 }` |
| `GET /api/support/conversations/:id/stream?ticket=` | | Server-Sent Events |

- `message` and each Rally message: 1 to 2000 characters after trimming. `rallyTranscript` is up to 10 `{ role: "user" | "assistant", content }`, saved as one `context` message. A body over 128 kB is `413`.
- Guests must send `name` (1 to 120 characters) and `email`; signed-in customers must send neither (`400`).
- `guestToken` is returned once. Only its SHA-256 hash is stored.
- One open (waiting or active) request per customer. For guests the rule applies to the tokens they send. A customer who replies to a solved request while another one is open gets `409` with `openConversationId`.
- `409 "This request is closed."` for any change to a closed request.

```jsonc
// POST /api/support/conversations
{
  "message": "My racket arrived with a cracked frame.",
  "name": "Gus Guest",
  "email": "gus@example.com",
  "rallyTranscript": [
    { "role": "user", "content": "Can I talk to a person?" },
    { "role": "assistant", "content": "Of course." }
  ]
}
// 201
{
  "conversation": {
    "id": 1, "status": "waiting",
    "preview": "My racket arrived with a cracked frame.",
    "createdAt": "2026-12-01T09:00:00.000Z",
    "lastMessageAt": "2026-12-01T09:00:00.000Z",
    "resolvedAt": null, "closedAt": null
  },
  "guestToken": "fPTngB-8vKl6BZqZPuhokfflL3AKzhadhLnfHhgf3BE",
  "queuePosition": 1, "isOpenNow": true, "nextOpenAt": null
}

// GET /api/support/conversations/1   (after an agent claimed and replied)
{
  "conversation": { "id": 1, "status": "active", "…": "as above" },
  "messages": [
    { "id": 1, "senderType": "context", "senderName": null,
      "body": "Customer: Can I talk to a person?\n\nRally: Of course.", "createdAt": "2026-12-01T09:00:00.000Z",
      "attachments": [] },
    { "id": 2, "senderType": "guest", "senderName": null,
      "body": "My racket arrived with a cracked frame.", "createdAt": "2026-12-01T09:00:00.000Z",
      "attachments": [
        { "id": 1, "fileName": "frame.jpg", "mimeType": "image/jpeg", "category": "image", "sizeBytes": 128212 }
      ] },
    { "id": 3, "senderType": "agent", "senderName": "Sam",
      "body": "Hi Gus, can you tell me your order number?", "createdAt": "2026-12-01T09:02:00.000Z",
      "attachments": [] }
  ],
  "events": [
    { "id": 1, "fromStatus": null, "toStatus": "waiting", "actorType": "guest", "actorName": null,
      "note": null, "createdAt": "2026-12-01T09:00:00.000Z" },
    { "id": 2, "fromStatus": "waiting", "toStatus": "active", "actorType": "agent", "actorName": "Sam",
      "note": null, "createdAt": "2026-12-01T09:01:00.000Z" }
  ],
  "queuePosition": null, "agentName": "Sam", "lastHandledBy": null,
  "isOpenNow": true, "nextOpenAt": null
}
```

### Support agents

Only the `support_agent` role (`403` for other roles, `401` without a session). Any agent can read any request. Only the agent who has it can reply, release and resolve.

| Endpoint | Answers |
|---|---|
| `GET /api/staff/support/queue` | `{ waiting, mine, isOpenNow, nextOpenAt }`. `waiting` is the longest wait first; `mine` is this agent's active requests |
| `GET /api/staff/support/conversations/:id` | `{ conversation, customer, assignedAgent, isMine, queuePosition, lastHandledBy, messages, events, isOpenNow, nextOpenAt }` |
| `POST /api/staff/support/conversations/:id/claim` | `200`, the shape of `GET :id`; `409 "Already taken"` unless it is waiting |
| `POST /api/staff/support/conversations/:id/release` | `200`, the shape of `GET :id`; `409` |
| `POST /api/staff/support/conversations/:id/messages` `{ message }`, or multipart with [files](#attached-files) | `201 { message, conversation }`; `409` |
| `GET /api/staff/support/conversations/:id/customer` | The [customer's account](#customer-details); `404` for a guest's request |
| `POST /api/staff/support/conversations/:id/resolve` | `200`, the shape of `GET :id`; `409` |
| `GET /api/staff/support/stream?ticket=` | Server-Sent Events |
| `GET /api/staff/support/conversations?status=&from=&to=&agentId=&q=&page=` | The history: `{ conversations, total, page, pageSize: 25 }`, newest first |
| `GET /api/staff/support/agents` | `[{ id, name }]` to filter the history by |

History filters are all optional and must all match. `from` and `to` are whole days (`YYYY-MM-DD`) in `SUPPORT_TIMEZONE`, by when the request was created. `agentId` matches anyone who claimed, released or solved the request, also after it moved on. `q` is part of a customer's or guest's name or email address (not message text). Each row is `{ id, status, customerType, customerName, customerEmail, preview, agentName, createdAt, lastMessageAt }`. Listing closes what is due first.

An unknown id is `404`. The `409` for release, reply and resolve is `"This request is not assigned to you."` or `"This request is not in progress."`. The waiting time runs from when the request last joined the queue (created, reopened or released).

```jsonc
// GET /api/staff/support/queue
{
  "waiting": [
    { "id": 1, "customerName": "Guest", "preview": "My racket arrived with a cracked frame.",
      "waitingSince": "2026-12-02T09:03:00.000Z", "waitingSeconds": 0,
      "isReopened": true, "lastHandledBy": "Sam Support" }
  ],
  "mine": [
    { "id": 4, "customerName": "Jamie Rivera", "preview": "Where is my order?",
      "claimedAt": "2026-12-02T09:00:00.000Z", "lastMessageAt": "2026-12-02T09:01:00.000Z" }
  ],
  "isOpenNow": true, "nextOpenAt": null
}

// POST /api/staff/support/conversations/1/claim   → 200 (messages and events as above, with full names)
{
  "conversation": { "id": 1, "status": "active", "claimedAt": "2026-12-01T09:01:00.000Z", "…": "…" },
  "customer": { "type": "guest", "name": "Gus Guest", "email": "gus@example.com" },
  "assignedAgent": { "id": "<profile uuid>", "name": "Sam Support" },
  "isMine": true, "queuePosition": null, "lastHandledBy": null,
  "messages": ["…"], "events": ["…"], "isOpenNow": true, "nextOpenAt": null
}
// the same call by a second agent → 409
{ "statusCode": 409, "message": "Already taken", "error": "Conflict" }
```

### Live updates

1. `POST /api/support/stream-ticket` with the session or `X-Support-Token`.
2. Open `EventSource` on the stream URL with `?ticket=`. A refused stream is an ordinary `401`, `403` or `404`.
3. After it opens, load the conversation or queue once: events from before the stream opened are not replayed.

A ticket opens a stream for 60 seconds, so an `EventSource` that reconnects later is refused: get a new ticket (and poll every 5 s meanwhile). A comment line is sent every 25 s.

| Stream | Event | `data` |
|---|---|---|
| conversation | `status` (first, then on every change) | `{ conversationId, status, resolvedAt, closedAt, queuePosition, agentName, lastHandledBy, isOpenNow, nextOpenAt, event }` (`event` is `null` the first time) |
| conversation | `message` | `{ conversationId, message }` |
| conversation | `queue` (while waiting, when the queue changes) | `{ conversationId, queuePosition, isOpenNow, nextOpenAt }` |
| agent | `queue` | `{ reason: "connected" }` first, then `{ reason, conversationId, status }` with `reason` one of `created`, `claimed`, `released`, `reopened`, `resolved`, `closed` |
| agent | `message` (requests assigned to this agent) | `{ conversationId, message }` |

```
event: status
id: 2
data: {"conversationId":1,"status":"active","resolvedAt":null,"closedAt":null,"queuePosition":null,"agentName":"Sam","lastHandledBy":null,"isOpenNow":true,"nextOpenAt":null,"event":{"id":2,"fromStatus":"waiting","toStatus":"active","actorType":"agent","actorName":"Sam","note":null,"createdAt":"2026-12-01T09:01:00.000Z"}}
```

### Guests and their emails

SCRUM-116. A guest gets two plain-text emails through the SMTP server of the invoices:

- **"We got your request #ID"** when the request is created.
- **"An agent replied to request #ID"**, at most once every 15 minutes for a request (stored in `agent_reply_emailed_at`).

They go to the address typed into the form, so they repeat nothing the visitor wrote: no name and no message. Signed-in customers get none. A mail server that fails never fails the request or the reply.

Each email has the private link `APP_URL/support/requests/ID?t=SIGNED`, where `SIGNED` is HMAC-SHA256 of the id with `SUPPORT_LINK_SECRET`. The page sends it to `POST /api/support/conversations/ID/link`:

| Answer | When |
|---|---|
| `200 { "guestToken": "…" }` | The link is right. This browser gets its own token, stored hashed in `support_guest_tokens`; earlier ones keep working (the newest 20 from links are kept) |
| `200 { "guestToken": null }` | This browser, or the signed-in owner, can already open the request |
| `404` | Wrong signature, or no such guest request |
| `410` | The request was closed more than 30 days ago, or now belongs to an account |
| `429` | More than 20 links a minute from one address |

The link opens that one request. Nothing lists requests by email address.

### Linking on sign-in

`POST /api/me/support/link` runs right after sign-in, next to the cart merge. A guest request moves to the account when **both** are true:

1. `X-Support-Token` has a token that opens it (this browser created it, or opened its emailed link), and
2. its email address is the account's address, confirmed in Supabase Auth.

The address alone is not enough. Public sign-up confirms an address only after its owner clicks **Confirm email** in the emailed link, but the seed scripts still mark their accounts as confirmed without proof (`email_confirm: true`), so the token is required as well. A moved request gets `customer_id`, loses all guest tokens and its emailed link, and gets the history line "Linked to your account" (the status and the place in the queue stay). A customer can end up with two open requests this way; creating then returns the newest.

### Attached files

SCRUM-48. Customers, guests and agents add files on the ordinary message routes, with `multipart/form-data`: the text as `message` (still 1 to 2000 characters) and up to **3** files as `files`. The first message of a request is JSON only. Who may write is the same as for text: the owner unless the request is closed (a reply to a solved one reopens it), or the agent who has it.

| Allowed | Extensions | Largest |
|---|---|---|
| JPEG, PNG, WebP images | `.jpg` `.jpeg` `.png` `.webp` | 10 MB |
| PDF | `.pdf` | 10 MB |
| MP4 and WebM video | `.mp4` `.webm` | 25 MB |

MB is 1,048,576 bytes. The type is read from the **first bytes** of the file. The extension must match it, and so must the type the browser sends (unless it sends none or `application/octet-stream`). So a renamed file is refused: `400` with a message naming the file, `413` when it is too large. One bad file refuses the whole message.

`GET /api/support/attachments/:id` sends a file to the owner of its request (session or `X-Support-Token`) and to any support agent. Everyone else gets the same `404` as for a file that does not exist. It is sent with its stored type, `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`, a `sandbox` content security policy and `Cache-Control: private, no-store`. A page cannot point an `<img>` at it, because the headers carry the proof: fetch it and show the bytes.

Files are stored either in `SUPPORT_UPLOAD_DIR` (`STORAGE_DRIVER=local`) or in the private `SUPABASE_SUPPORT_BUCKET` (`STORAGE_DRIVER=supabase`) under random 48-hex keys; the database keeps only the file name, MIME type, size and key (`support_attachments`).

- Under `STORAGE_DRIVER=supabase`, `POST /api/support/attachments/:id/url` enforces the same owner/agent authorization (`404` otherwise) and issues a 60-second signed URL so images and large downloads flow directly from Supabase Storage CDN (non-images always force `Content-Disposition: attachment`). `GET /api/support/attachments/:id` remains supported for both drivers.
- Under `STORAGE_DRIVER=local`, keep `SUPPORT_UPLOAD_DIR` outside anything a web server publishes, and note that developers sharing one database only see files uploaded on their own machine.
- Uploads always pass through NestJS (`SupportFileStore`); never add browser write policies on `storage.objects`.
- Files are held in memory while an upload is handled, at most 75 MB for one message.
- A reverse proxy must allow request bodies of about 76 MB on the two message routes.

## Media storage

All product, category and support uploads pass strictly through NestJS with auth/role checks, magic-byte + MIME + extension validation, and byte-size limits. Built-in frontend assets (`frontend/src/assets/catalogue/*.webp` and `frontend/public/images/category-*.webp`) remain the automatic fallback whenever a product or category has no uploaded `image_url`.

| Endpoint | Role | What it does |
|---|---|---|
| `POST /api/staff/products/:id/images` | `product_manager` | Multipart upload (`file`, max 5 MB JPG/PNG/WebP; optional `altText`, `isPrimary`). Strips EXIF and creates WebP `thumb` (300px), `card` (600px) and `full` (1200px) variants under immutable keys. |
| `PATCH /api/staff/products/:id/images/:imageId` | `product_manager` | Promotes a photo with `isPrimary: true` or updates `sortOrder` or `altText` and syncs `products.image_url`. |
| `DELETE /api/staff/products/:id/images/:imageId` | `product_manager` | Removes the gallery image and unused variants, retaining a full WebP referenced by an order; promotes the next image or resets `products.image_url = null` (restoring the built-in fallback). |
| `POST /api/staff/categories/:id/image` | `product_manager` | Multipart upload (`file`, max 5 MB JPG/PNG/WebP) producing `card` (800×533) and `full` (1600×1067) WebP variants. |
| `DELETE /api/staff/categories/:id/image` | `product_manager` | Clears the uploaded category photo so the built-in `/images/category-<slug>.webp` fallback applies. |
| `GET /api/media/:scope/:entityId/:fileName` | Public (`STORAGE_DRIVER=local` only) | Serves processed local catalogue WebP variants with `Cache-Control: public, max-age=31536000, immutable`. Under `STORAGE_DRIVER=supabase`, public URLs load directly from Supabase Storage CDN. |

Order history uses the image URL saved at checkout. For orders without a snapshot, including older rows, the storefront uses the saved model code to look up the built-in photo. A full image referenced by an order stays publicly accessible under its original URL after gallery removal.

### One-time Supabase Storage setup

Use separate buckets for catalogue and support files. Setup checks both buckets before writing and refuses to change the visibility of an existing bucket. Check the bucket names and access policies if setup stops.

Run setup before switching `STORAGE_DRIVER` to `supabase` in `backend/.env`.

```bash
npm run storage:setup            # idempotently creates/updates catalogue-media (public) and support-attachments (private)
npm run storage:seed-catalogue   # optional: uploads built-in product/category WebP assets only where image_url IS NULL
```

### Moving existing local uploads

Changing the driver does not copy files. If local uploads already exist, take a database and file backup, pause uploads and checkout, and keep the old deployment available for rollback.

1. Run `storage:setup`. Verify that the support bucket is private and has no public read policy.
2. Copy each file named by `support_attachments.storage_path` from `SUPPORT_UPLOAD_DIR` to the private bucket using the same key and recorded MIME type. Use server-side credentials, cache control 0 and no overwrite. Check byte counts and checksums before switching.
3. Copy all WebP files under `CATALOGUE_UPLOAD_DIR` to the catalogue bucket preserving relative paths, including full images retained for orders. Verify the copies. In one database transaction replace only the `/api/media/` prefix with the new public bucket URL in `product_images` variant URLs, `products.image_url`, both category URLs and `order_items.product_image_url`. Leave keys, nulls and external URLs unchanged.
4. Switch the driver and verify an old order, a product gallery, a category and an authorized support download. Verify that anonymous support downloads fail. If checks fail, restore the database backup and local driver before resuming writes. Retain the original files until verification is complete.

### Customer details

SCRUM-50. `GET /api/staff/support/conversations/:id/customer`, support agents only. It takes a request id, never a customer id, so it reaches only customers who have written to support. Every agent can read every request, so every agent can open these.

```jsonc
{
  "name": "Jamie Rivera", "email": "jamie@example.com", "memberSince": "2026-03-14T09:00:00.000Z",
  "cart": { "items": [ { "productId": "1", "name": "Pro Racket", "quantity": 3, "price": 90, "lineTotal": 270 } ], "total": 270 },
  "orders": [ { "id": 7, "orderNumber": "RLY-7", "placedAt": "2026-11-07T12:00:00.000Z", "status": "in_transit", "total": 107,
                "items": [ { "name": "Pro Racket", "quantity": 2 } ] } ],
  "wishlist": [ { "productId": 4, "name": "Court Shoes", "price": 60, "inStock": false } ]
}
```

`orders` are the newest five, with their delivery status. There are no addresses, tax ids, invoices or payment data. The cart and orders come from the cart and order history services. The wishlist comes from the customer’s saved `wishlist_items`. A guest's request answers `404`; the agent already has the name and email from the request.

### Limits and privacy

- 20 messages a minute for each user, guest request or, for a guest's first message, IP address (uploads count); 5 new requests an hour for the guests behind one IP address (`429`). The general limit of 100 requests a minute per IP also applies to each route; file downloads take 300.
- The event bus, the limits and the ticket signing key live in memory. **Run one API instance:** a second one would not see the first one's live events or accept its tickets.
- Support routes log only the kind of an unexpected error, never its message, so no message text, email, token or file name reaches the logs. Stream tickets are in the URL: keep query strings out of any proxy's access log.
- Messages are stored and returned as plain text. The frontend must render them as text. The Rally transcript comes from the browser and is not verified.

## Rally, the shopping assistant

| Endpoint | What it does |
|---|---|
| `POST /api/assistant/chat` `{ "messages": [{ "role": "user", "content": "…" }] }` | Returns `{ reply, products, contact? }`. Open to guests; with a customer's `Authorization` header Rally can read that customer's own orders. |
| `GET /api/assistant/contact` | `{ phone, email, hours }` for "Talk to a person". No AI involved. |

- **Input:** 1 to 20 messages, `role` is `user` or `assistant`, each `content` 1 to 2000 characters after trimming, the last one from the user. Anything else is `400`; a body over 128 kB is `413`.
- **Reply:** `products` holds up to 4 `{ id, name, brand, price, oldPrice?, stock, image, model }`: the products the tools returned *and* the reply names. `image` is the uploaded photo or `null`; the frontend then shows its catalogue photo for `model`. `contact` is present when the reply gives the support phone or email.
- **Tools** (Gemini function calling, read only, at most 4 rounds per message): `search_products`, `get_product`, `my_orders` and `store_info`. They use the same services as the shop and order history pages. `my_orders` takes the customer from the session only and answers `signedIn: false` to guests and staff.
- **Offline:** without `GEMINI_API_KEY` and `GEMINI_MODEL` the answer is a normal `200` with `offline: true`, the offline note as `reply` and the contact details (a missing key is not a failure, so the browser logs no error). When Gemini fails or takes more than 15 seconds for a call (30 for the whole reply), the answer is `503` with the contact details.
- **Limit:** 20 messages a minute per signed-in user, or per IP address for guests (`429`), counted in memory. The general limit of 100 requests a minute per IP also applies.
- **Privacy:** the server stores no conversation. Messages, and the tool results they lead to (for a signed-in customer: order numbers, dates, items, prices and status, but no name, email or address), are sent to Google to produce the reply. Google may use free-tier requests to improve its products, so type no personal data into a demo with a free key.
- The instructions Rally follows are in `src/assistant/assistant.prompt.ts`.

## Demo accounts and roles

```bash
npm run seed:demo                                   # one demo account per role (safe to re-run)
npm run seed:catalogue                              # demo categories and products (adds missing rows only)
npm run seed:demo-data                              # Casey's orders in every delivery status, a sold-out product, a comment waiting for approval, and past orders of three more buyers for the popularity order (local database only)
npm run user:set-role -- someone@example.com sales_manager
```

Roles: `customer`, `product_manager`, `sales_manager`, `support_agent`. `set-role` is the only way to create staff. `seed:demo` and `seed:catalogue` refuse to run when `NODE_ENV=production`. `seed:catalogue` keeps stock and manager edits for products that already exist. Run `seed:demo-data` after both commands, using a database on this machine.

On a fresh local database, sign in as `casey@rally.store` / `Rally1234` for one processing order, one in transit and two delivered orders. The recent delivered order is eligible for returns and has an approved and a pending comment. The other delivered order contains `PM-CAP-WHT` and has its purchase, payment and invoice dates set to 40 days ago (SCRUM-165). Delivery is completed through the usual status updates when the seed runs. The return window closes based on the purchase date. Casey's existing orders are left as they are, including databases that already have only the original three. To see all four examples, run the three seeds on a fresh local database. The seed also keeps `AD-FLTR-GRY` at stock 0.

SCRUM-120 adds `riley@rally.store`, `morgan@rally.store` and `sam@rally.store` (all `Rally1234`) with 10 delivered orders, placed through the usual cart and checkout. Nine purchases are from 4 to 19 days ago and one of Morgan's is from 40 days ago. Sorting by popularity shows `PM-BTL-RED` (7 sold), `NK-AF1-WHT` (6), `AD-3STR-BLK` (5), `GY-MAT-SET2` (4), `NK-EGOLI-WHT` (3) and `AD-CAP-BLU` (2) first.

| Role | Email | Password |
|---|---|---|
| Customer | jamie@rally.store | Rally1234 |
| Product Manager | product@rally.store | Staff1234 |
| Sales Manager | sales@rally.store | Staff1234 |
| Support Agent | support@rally.store | Staff1234 |

## Commands

| Command | What it does |
|---|---|
| `npm run start:dev` | Runs the API with live reload |
| `npm test` | Unit tests (Vitest) |
| `npm run test:e2e` | End-to-end tests against a fake Supabase (no network, no database) |
| `npm run test:database` | The backend against a real local PostgreSQL with every migration applied; needs an empty `rally_test_*` database in `RALLY_DATABASE_TEST_URL` (see [database guide](../supabase/README.md)) |
| `npm run invoices:encrypt` | Counts the invoices whose name and address are still readable in the database. With `-- --apply` it encrypts them. Back up the database first, and make sure everybody runs this version or a newer one. It refuses to run with a key that does not open the data already there |
| `npm run lint` | oxlint |
| `npm run build` | Compiles to `dist/` |

## Folder structure

```
backend/
├── prisma/schema.prisma        Prisma model of public.profiles
├── prisma.config.ts
├── src/
│   ├── main.ts, app.module.ts, app.setup.ts
│   ├── config/env.ts           validates the environment at startup
│   ├── auth/                   JWT guard, roles guard, decorators, register/me endpoints
│   ├── users/                  create account, set role (Supabase admin API + Prisma)
│   ├── assistant/              Rally chat endpoint, Gemini client and tools (SCRUM-113)
│   ├── support/                live support requests, agent queue, live updates, files and customer
│   │                           details (SCRUM-47, SCRUM-49, SCRUM-116, SCRUM-48, SCRUM-50)
│   ├── staff/                  placeholder role-protected endpoints
│   ├── invoices/               invoice endpoints, PDF (pdfkit) and email (nodemailer)
│   ├── deliveries/             product manager delivery list and status updates (SCRUM-34)
│   ├── common/crypto/          AES-256-GCM field encryption
│   ├── prisma/, supabase/      shared services
│   └── scripts/                seed:demo, seed:catalogue, seed:demo-data and user:set-role
├── test/                       e2e tests and test helpers
└── var/                        uploaded support files in development (not in Git)
```

## Revenue overview

`GET /api/staff/sales-analytics?from=YYYY-MM-DD&to=YYYY-MM-DD` is available to sales managers. Both dates are inclusive in `Europe/Istanbul`. The response contains the range, its totals, daily amounts in date order, and `zeroCostLineCount`, the number of included order lines with a saved unit cost of zero. Days without sales have no row. Monetary amounts are exact decimal strings in USD.

Revenue sums the discounted prices saved on the order lines. Product cost sums the saved per-unit costs multiplied by quantity. Profit or loss is revenue minus product cost. This is a booked product sales report. It excludes cancelled orders, tax and delivery fees. Later refunds remain in the original sale totals.

Checkout records the product manager's cost, including an explicit zero. If no cost is set, checkout records half the discounted unit price, rounded to the nearest cent with half a cent rounded up. Historical zeroes are preserved because the order item does not distinguish a legitimate zero cost from the old default used for an unset cost. The report flags ranges containing either kind of zero because missing costs can overstate profit.
