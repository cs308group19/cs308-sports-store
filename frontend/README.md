# RALLY — Frontend

Customer store and staff dashboards for the CS308 online store project (Team 19).

Built with **React + TypeScript**, bundled with **Vite**, styled with **plain CSS**.

New to the code? Start with the [frontend walkthrough](WALKTHROUGH.md).

## Run it

```bash
cd frontend
npm install
cp .env.example .env   # then fill in the Supabase URL and publishable key
npm run dev
```

Then open http://localhost:5173. Log in and sign up need the backend running too (see [`../backend/README.md`](../backend/README.md)); in development Vite forwards `/api` to `http://localhost:3000`.

| Command | What it does |
|---|---|
| `npm run dev` | Starts the app with live reload |
| `npm run build` | Checks types, then builds into `dist/` |
| `npm run preview` | Serves the built app |
| `npm run typecheck` | Checks types only |

## Folder structure

```
frontend/
├── index.html
├── public/                  static files (favicon)
└── src/
    ├── main.tsx             entry point
    ├── App.tsx              app state and page switching
    ├── app/navigation.ts    page names and the menu for each role
    ├── auth/                AuthProvider (session + current user), role labels, password rules,
    │                        demo account list shown on the login page
    ├── lib/                 supabase.ts (login/session client), api.ts (calls the backend)
    ├── components/
    │   ├── assistant/       Rally, the shopping assistant bubble and chat panel (SCRUM-113),
    │   │                    and its "talk to a person" mode (SCRUM-47)
    │   ├── support/         status chip, conversation timeline, reply box and attached files,
    │   │                    shared by the Rally panel and the support desk
│   ├── layout/          Header, Footer, DashboardShell
    │   └── ui/              Button, Icon, Stars, ProductCard, Tracker, Stat, SectionHead
    ├── pages/
    │   ├── auth/            Log in (all roles) and Sign up (customers)
    │   ├── customer/        Home, Shop, ProductDetail, Cart, Checkout, Invoice,
    │   │                    Orders, Wishlist, Profile, ReviewForm
    │   ├── product-manager/ ProductManagement, Deliveries, ReviewQueue
    │   ├── sales-manager/   Pricing, Invoices, Analytics, Refunds
    │   └── support-agent/   SupportDesk
    ├── services/mockStore.ts  sample products and orders (to be replaced by API calls)
    ├── styles/global.css    all styles
    ├── types/models.ts      shared data types (Product, Order, CartLine…)
    └── utils/format.ts      small helpers (money format, file types)
```

## Current state

- Pages move from sample data to the backend one card at a time. `src/services/mockStore.ts` is the only place the sample data lives.
- Live support (the Rally panel and the support desk) uses only the backend. See [Live support](#live-support).
- Log in and sign up are real: Supabase Auth keeps the session, and the backend decides the role. Everything else is still sample data.
- Everyone who signs up is a **customer**. Staff roles are assigned by the backend (`npm run user:set-role`), never from the browser.

## Speed and failures (SCRUM-118)

| What | Where | Rule |
|---|---|---|
| A page that cannot draw | `components/ui/ErrorBoundary.tsx`, used in `App.tsx` and `main.tsx` | A message with "Try again" and "Home page" instead of a blank screen. It resets when another page opens. The Rally chat has its own boundary, so a chat failure never takes the page down |
| A request that never answers | `lib/api.ts` | 15 s for a request, 45 s for a file, then an error a visitor can read. The sign-in check at start-up gives up waiting after 8 s and opens the store as for a guest (`auth/AuthProvider.tsx`) |
| Looping animations | `hooks/useWhileVisible.ts`, `utils/tabVisibility.ts`, the end of `styles/global.css` | A section with animations gets `data-offscreen="true"` while it is scrolled away, and the page gets `data-tab-hidden="true"` while the tab is hidden: every animation inside pauses. Reduced motion still switches them off |
| The travelling balls (logo, Rally bubble, intro) | `utils/ballMotion.ts` | Transform keyframes along the path, not SVG `<animateMotion>`, which kept the main thread busy sixty times a second. The balls pause with the rules above |
| Backdrop blur | `styles/global.css` | Only on the header bar and the open Rally panel. Cards, lists, chips and the toast use a plain semi-transparent background |
| Fonts | `public/fonts`, `styles/fonts.css`, `public/fonts/README.md` | Served by the site itself (Inter, Inter Tight, Anton, Italiana, JetBrains Mono; latin and latin-ext), so the first paint never waits on fonts.googleapis.com and the store works without the internet |
| Images | everywhere an `<img>` is used | Every image has `width` and `height`; everything below the first screen has `loading="lazy"` |
| Page changes | `App.tsx`, `styles/global.css` | A new page starts at the top at once, and a shop page is at least one screen tall, so the footer never jumps while a page loads |

## Live support

SCRUM-47 and SCRUM-49. The API is described in [`../backend/README.md`](../backend/README.md#live-support).

| File | What it does |
|---|---|
| `services/supportApi.ts` | Every support route: time limits, what each failure means, and one session refresh when it has expired |
| `services/supportTokens.ts` | A guest's tokens, in `localStorage` under `rally.support.tokens` (newest 20) |
| `services/liveChannel.ts` | The Server-Sent Events stream. When it drops: a load every 5 s, and a new ticket after 5, 10, then every 30 s |
| `components/assistant/supportHandoff.ts` | Which part of the panel shows, and the request it follows (`rally.support.current`) |
| `utils/supportThread.ts` | Joins loads and stream events, in any order, without duplicates |
| `utils/supportView.ts`, `utils/supportDesk.ts` | Wording, checks, the queue's new-request and new-message rules |
| `pages/support-agent/` | The support desk: queue, my chats, the history, the live chat |
| `components/support/` | Also `useSupportList.ts`: the visitor's own requests, for the menu badge, the profile card and the list |
| `pages/customer/SupportRequests.tsx`, `SupportRequestPage.tsx` | "My support requests" (`/support/requests`) and one request (`/support/requests/:id`) |
| `utils/supportRoutes.ts` | Those addresses, including the private link of an email (`?t=`), whose token is exchanged and then removed from the address |
| `utils/supportFiles.ts` | Which files can be attached and their limits (the backend checks the contents), and the wording |
| `services/supportUpload.ts` | Sends a message with files, with progress (`XMLHttpRequest`: `fetch` cannot report it) |
| `components/support/` | Also `useAttachments.ts` (choosing, drag and drop), `PendingFiles.tsx` (previews before sending) and `MessageAttachments.tsx` (image thumbnails, PDF and video tiles; each file is fetched with the session or token and shown from memory) |
| `pages/support-agent/CustomerPanel.tsx` | Next to the chat: a customer's cart, latest orders and wishlist; for a guest only the name and email |

What is typed to a person is never added to the Rally chat, so it is never sent to the assistant. Neither are attached files.

Files can be added to a request that exists: with the paperclip button or by dropping them on the chat. They need a message to go with them. Chosen files belong to one request, so switching chats at the desk never moves them to another customer.

After sign-in, `App.tsx` merges the guest cart and moves this browser's guest support requests with the account's email address to the account (SCRUM-116).

### Demo accounts

Created in Supabase by `npm run seed:demo` in the backend. One login form serves every role and opens the right dashboard.

| Role | Email | Password |
|---|---|---|
| Customer | jamie@rally.store | Rally1234 |
| Product Manager | product@rally.store | Staff1234 |
| Sales Manager | sales@rally.store | Staff1234 |
| Support Agent | support@rally.store | Staff1234 |

Guests can browse and use the cart without logging in. Login is only required at checkout, and for staff dashboards.
