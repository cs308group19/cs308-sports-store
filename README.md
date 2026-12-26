# RALLY

An online sports store with live support, built for CS308 Software Engineering at Sabancı University by Group 19.

Customers browse and search products, buy them with a simulated payment, follow their delivery, and cancel or return orders. Product managers, sales managers and support agents each have their own dashboard.

![The home page](docs/screenshots/home.webp)

| Product page | Sales manager's overview |
|---|---|
| ![A product page](docs/screenshots/product.webp) | ![Revenue, cost and profit for a date range](docs/screenshots/overview.webp) |

## What each person can do

| Who | What |
|---|---|
| Guest | Browse, search and sort products, fill a cart, read the guides, chat with support. The cart is kept after signing in |
| Customer | Check out, get the invoice on screen and by email as a PDF, follow orders, cancel an order while it is processing, return delivered products within 30 days, rate and review what was delivered, keep a wishlist |
| Product manager | Add products and categories, change stock, upload photos, move deliveries forward, approve or reject comments, view invoices |
| Sales manager | Set prices and discounts, view and save invoices for a date range, see revenue, cost and profit, approve or reject returns |
| Support agent | Take customers from a queue, chat live, exchange files, and see the customer's cart, orders and wishlist next to the chat |

A few rules the server enforces:

- The last item in stock can be sold only once, also when two customers pay at the same moment.
- A refund gives back the price that was paid, with the discount of that day, and puts the product back in stock.
- A comment is shown only after a product manager approves it. A rating counts at once.
- Customers who saved a product in their wishlist get a notification and an email when it goes on sale.

The payment is simulated: no real card is charged, and only the brand and the last four digits of a card are stored.

## How it is built

```
 React + TypeScript (Vite)            the store and the staff dashboards
          |
          |  REST, and Server-Sent Events for the live chat
          v
 NestJS (Node.js)                     prices, permissions and every rule
          |
          |  Prisma
          v
 PostgreSQL on Supabase               data, accounts and uploaded files
```

The browser signs in with Supabase Auth and sends its token to the API. The API reads the role from the database on every request. The browser never talks to the database directly.

| Folder | What is in it | Read more |
|---|---|---|
| `frontend/` | The pages, in React and plain CSS | [README](frontend/README.md), [walkthrough of the code](frontend/WALKTHROUGH.md) |
| `backend/` | The API, one folder per feature | [README](backend/README.md) |
| `supabase/` | The database, as SQL files in order | [README](supabase/README.md) |
| `backend/test/` | API and database tests, and guides to try the harder cases by hand | [Concurrency](backend/test/concurrency.md), [cancel, return and refund](backend/test/cancel-return-refund.md) |

## Run it

You need Node.js 24 or newer and a Supabase project. The [database guide](supabase/README.md) and the [backend guide](backend/README.md#setup) explain how to prepare the project and what goes in each `.env` file.

```bash
# the API, on http://localhost:3000/api
cd backend
npm install
cp .env.example .env     # then fill it in
npm run start:dev

# the store, on http://localhost:5173 (in a second terminal)
cd frontend
npm install
cp .env.example .env     # then fill it in
npm run dev
```

Never commit a `.env` file.

## Tests

| Command | Where | What it checks |
|---|---|---|
| `npm test` | `backend/` | The rules, one piece at a time |
| `npm run test:e2e` | `backend/` | The API routes and who may use them |
| `npm run test:database` | `backend/` | The API on a real, empty PostgreSQL, including two people acting at the same moment. [How to start one](supabase/README.md#testing-against-a-real-postgresql) |
| `npm test` | `frontend/` | The pages and the calls to the API |

## Team

| Member | GitHub | Main areas |
|---|---|---|
| Baran Aksoy | [@BaranSUnet](https://github.com/BaranSUnet) | Reviews, wishlist and discount notifications, revenue and profit, invoice lists for managers, product page |
| Sezgin Berk Özer | [@SezginBerkOzer](https://github.com/SezginBerkOzer) | Cart, order history, products and categories for the product manager |
| Rayen Tabassi | [@Rayen12354333](https://github.com/Rayen12354333) | Storefront design, invoices, deliveries, prices and discounts, cancel, return and refund, live support, Rally the shopping assistant |
| Yiğit Turan | [@yigitturan1-cmd](https://github.com/yigitturan1-cmd) | Sign-up form, tax ID and address on the profile and at checkout, tests for checkout, reviews and products, storefront fixes |
| Emre Tutal | [@EmreTutal](https://github.com/EmreTutal) | Sign-in and accounts, database, search, checkout, product photos, safety when people act at the same time |
| Naz Üstün | [@nazustun](https://github.com/nazustun) | Product and category API, shop and product page data, profile page, tests for support and reviews |

Everyone works on both the frontend and the backend. The [walkthrough](frontend/WALKTHROUGH.md#9-who-built-what) lists who to ask about each part.

## How we work

We work from a [Jira board](https://project308.atlassian.net/jira/software/projects/SCRUM/boards/1/backlog). A change has a card, its own branch, and a pull request that a teammate reviews before it goes into `main`. The card number is in the branch name and the commits.
