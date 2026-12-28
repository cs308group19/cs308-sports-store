# RALLY frontend walkthrough

SCRUM-70. A short tour of `frontend/` so you can find your way and add a page on your own.
Every path below is relative to `frontend/`.

## 1. Run it

```bash
cd frontend
npm install
cp .env.example .env    # then fill in the values
npm run dev             # http://localhost:5173
```

| Command | What it does |
|---|---|
| `npm run dev` | Starts Vite with live reload |
| `npm run build` | Checks types (`tsc --noEmit`), then builds into `dist/` |
| `npm run preview` | Serves the built `dist/` folder |
| `npm run typecheck` | Checks types only |
| `npm test` | Runs every test once (`vitest run`) |
| `npm run test:watch` | Runs the tests again on every save |

The `.env` names the frontend reads:

- `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`: required. If one is missing,
  `src/main.tsx` shows `config/SetupMessage.tsx` instead of a blank page (see `config/env.ts`).
- `VITE_API_URL`: optional. Leave it out in development: `vite.config.ts` forwards `/api` to the
  backend on `http://localhost:3000`.

Sign in, the cart and most pages need the backend running too (see `../backend/README.md`).

## 2. Folder map

Everything lives in `src/`.

| Folder | What lives there |
|---|---|
| `main.tsx`, `App.tsx` | Start-up, and the app state that decides which page shows |
| `app/` | `navigation.ts`: page names, the menu of each role, address parsing |
| `auth/` | `AuthProvider.tsx` (session and current user), roles, password rules, profile calls |
| `components/` | Shared pieces: `layout/` (Header, Footer, DashboardShell), `ui/` (Button, Icon, ProductCard...), `home/` (home page sections), `checkout/`, `assistant/` (the Rally chat), `support/` (support chat parts) |
| `config/` | The check for missing `.env` values |
| `content/` | Fixed text that is not in the database: `guides.ts`, `gearTips.ts` |
| `hooks/` | React hooks: `useMediaQuery`, `useReveal`, `useWhileVisible`... |
| `lib/` | `api.ts` (calls the backend), `supabase.ts` (sign-in client), `guestToken.ts` |
| `pages/` | One folder per role: `auth/`, `customer/`, `product-manager/`, `sales-manager/`, `support-agent/` |
| `services/` | One file per backend area (`productApi.ts`, `cartApi.ts`...) |
| `styles/` | `global.css` (almost all styles) and `fonts.css` |
| `types/` | Shared data types: `models.ts`, `invoice.ts`, `orderHistory.ts` |
| `utils/` | Small pure helpers: money format, routes, cart totals, checks |
| `assets/` | Catalogue photos |

## 3. How a page opens

There is no router library. `App.tsx` keeps one piece of state, `view`, and draws the page for it.

- `View` (in `app/navigation.ts`) is the list of every page name: `"home"`, `"shop"`, `"guide"`,
  `"cart"`, `"pm-deliveries"`, `"support"`...
- `roleDefaults` is the first page of each role (a sales manager starts on `"sales-analytics"`).
- `roleNav` is the menu of each role, as `[label, view]` pairs. The Header draws it.
- `staffViews` is the set of staff-only pages. It also picks the look: `app--staff` or `app--shop`.
- `pageOf(location)` turns an address into a page when the app starts or on Back:
  `/auth` opens `"login"`, `/support/requests` opens `"support-requests"`,
  `/support/requests/<id>` opens `"support-request"` (see `utils/supportRoutes.ts`), `/guides/<slug>` opens `"guide"`
  (an unknown slug opens home), `/products/<id>` opens `"product"`, the addresses in `OWN_PATHS`
  open their page (`/shop`, `/cart`, `/checkout`, `/orders`, `/staff/deliveries`...; `ownPath(view)`
  gives the address back), and anything else opens `"home"`. The invoice and the review form have no
  address of their own and stay at `/`.
- `navigate(next)` in `App.tsx` changes the page. It sends guests to the login page first for
  checkout, orders, returns, the profile and staff pages, pushes the new address with
  `window.history.pushState`, and scrolls to the top.
- Opening an address is checked once the session has loaded. A guest who opens `/checkout`,
  `/orders`, `/returns`, `/profile` or a staff page signs in first and comes back to it
  (`returnTo`). A customer who opens a staff page lands on home. Staff who open a page that is not
  in their menu land on their dashboard.

```
 address (/guides/first-running-shoe)
        |
        v
   pageOf()  ---->  view = "guide", guideSlug = "first-running-shoe"
        |
        v
   App.tsx  screen: if (view === "guide") return <GuidePage ... />
        ^
        |
 click -> navigate("shop") / openGuide(slug) -> setView + history.pushState
 Back/Forward -> "popstate" event -> pageOf(window.location) -> switchView(...)
```

**Back and Forward.** A `popstate` listener in `App.tsx` reads the address again with `pageOf()`.
The shop also keeps its search in `history.state`, so Back reopens the same search, and the
invoice keeps its number there.

**Why the restore-session effect checks the address once.** After a reload, a signed-in staff
member stays on a page of their own menu, and lands on their dashboard from any other page. The
effect guarded by `restoredSession` (a `useRef`) does that one time, when `loading` turns false. If
it did so on every change, a staff member could never open a page outside their menu, such as the
store. Later it only acts when Back opens an invoice or a page of another role. An emailed support
link (`"support-request"`) is left alone.

## 4. Talking to the server

All calls go through `lib/api.ts`:

- The base is `import.meta.env.VITE_API_URL || "/api"`.
- `apiFetch<T>(path, options)` adds the Supabase access token (unless `auth: false`), sends JSON
  and reads JSON back. It gives up after 15 s (`REQUEST_TIMEOUT_MS`).
- `apiFetchFile(path)` downloads a file, like an invoice PDF (45 s, `FILE_TIMEOUT_MS`).
- Every failure becomes an `ApiError` with a `status` and a message a person can read.
  Status `0` means a timeout or no network.

Pages never call `fetch` themselves. They call a service in `services/`, one file per area:

| File | Area |
|---|---|
| `productApi.ts` | Products, categories, search and sort |
| `cartApi.ts` | Guest and customer cart, merge after sign-in |
| `checkoutApi.ts` | Placing an order |
| `orderApi.ts` | Order history and status labels |
| `invoiceApi.ts` | Invoices and the PDF |
| `deliveryApi.ts` | The product manager's deliveries |
| `reviewApi.ts` | Reviews and the review queue |
| `supportApi.ts`, `supportUpload.ts`, `liveChannel.ts` | Live support, files, the live stream |
| `assistantApi.ts` | The Rally shopping assistant |

**Showing errors.** A service usually has a small helper such as `cartErrorMessage(error)` or
`orderErrorMessage(error)`: the server's message for an `ApiError`, a friendly default otherwise.
The page keeps it in state and shows it. See `pages/customer/Orders.tsx`:
`setError(orderErrorMessage(caught))`, then `{error && <p>{error}</p>}`. Short messages go to the
toast through the `notify` prop that `App.tsx` passes down. If a page crashes while drawing,
`components/ui/ErrorBoundary.tsx` shows "Try again" instead of a blank screen.

## 5. Sign-in and roles

- `auth/AuthProvider.tsx` wraps the app (see `main.tsx`). It restores the Supabase session on load
  and asks the backend who the user is. The role always comes from the backend.
- `useAuth()` gives any component `{ user, loading, signOut, ... }`. `user` is `null` for a guest.
- The 4 roles (`Role` in `types/models.ts`): `"Customer"`, `"Product Manager"`,
  `"Sales Manager"`, `"Support Agent"`. `auth/roles.ts` turns the backend names
  (`product_manager`...) into these labels.
- Everyone who signs up is a customer. Staff roles are set on the backend only.

**How staff pages are protected in the browser:**

1. `navigate()` sends a guest or a customer who asks for a `staffViews` page to the login page.
2. An effect in `App.tsx` leaves a staff page, orders, returns or the profile if the session ends.
3. The Header only shows `roleNav[role]`, so a customer never sees a staff link.

This is only for a good experience. **The backend checks the token and the role again on every
request**, so hiding a page is never the real protection.

## 6. Styling

- Plain CSS, almost all in `styles/global.css`. No CSS modules, no Tailwind.
- A page may keep its own CSS file next to it when only that page uses the styles, for example
  `pages/sales-manager/analytics.css`, imported by `Analytics.tsx`. The same naming rules below apply.
- The design tokens are the `:root` variables at the top: colours (`--ink`, `--accent`, `--hot`,
  `--panel`...), fonts (`--font-head`, `--font-body`, `--font-mono`), radius (`--r-sm`, `--r-md`,
  `--r-pill`), shadows and timing (`--dur`, `--ease-out`). Use them instead of new hex values.
- Two looks: the storefront is dark (`.app--shop`, white text on `--ink`), the staff pages are
  light (`.app--staff`, `--ink` on `--surface`). `App.tsx` picks one with `staffViews.has(view)`.
- Older names like `--navy` and `--orange` are kept so the staff pages keep working. Do not remove them.

**Adding styles without breaking other pages:**

1. Search `global.css` for the class name before you add it (`grep -n "\.my-class" src/styles/global.css`).
   Names like `.card` or `.title` are probably taken.
2. Prefix new classes with your page or component name (`.guide`, `.guide-photo`).
3. Scope a rule for one look with `.app--shop ...` or `.app--staff ...`.
4. Add your block next to the related section, with a one-line comment naming the card.

## 7. Tests

Vitest runs in **Node**, not a browser (`vitest.config.ts`: `environment: "node"`, files
`src/**/*.test.ts`). There is no DOM, so tests check logic, HTML strings and calls. We use three kinds:

| Kind | How | Example |
|---|---|---|
| Plain logic | Call a function, check the result | `src/utils/guideRoutes.test.ts` (`pageOf`, `parseGuidePath`) |
| Components | Draw to HTML with `renderToStaticMarkup` from `react-dom/server`, check the text | `src/pages/customer/GuidePage.test.ts` |
| Services | Replace the network: `vi.stubGlobal("fetch", ...)`, or `vi.mock("../lib/api", ...)` and check what `apiFetch` was called with | `src/lib/api.test.ts` (stubGlobal), `src/services/cartApi.test.ts` (vi.mock) |

Tips: when you `vi.mock` a module, import the file under test afterwards with `await import(...)`.
Mock hooks that need a browser, like `hooks/useMediaQuery`, as `GuidePage.test.ts` does.

## 8. Add a new page, step by step

Worked example: the Guides page (SCRUM-134), one guide at `/guides/<slug>`.

1. **Name the page.** Add a member to `View` in `app/navigation.ts` (`| "guide"`).
2. **Decide who sees it.** A menu entry goes in `roleNav`. A staff page also goes in `staffViews`.
   Guides are public, so neither was needed.
3. **Give it an address.** A page without a number or name in its address needs one line in
   `OWN_PATHS` (`app/navigation.ts`). Otherwise add a parser and a path builder in `utils/`
   (`utils/guideRoutes.ts`: `parseGuidePath`, `guidePath`), then use the parser in `pageOf()`.
   Without this, the page is at `/` and a reload opens home.
4. **Open it.** In `App.tsx`, call `navigate("your-view")`, or write an opener when it needs extra
   state, like `openGuide(slug)`: it sets `guideSlug`, calls `switchView("guide")` and pushes
   `guidePath(slug)`. Also read the new state in the `popstate` listener.
5. **Draw it.** Add a branch in the `screen` block of `App.tsx`:
   `if (view === "guide") return <GuidePage ... />`. Pass callbacks as props
   (`openProduct`, `addToCart`...) instead of importing App state.
6. **Load its data.** Add or extend a file in `services/` that uses `apiFetch`. Guides are fixed
   text, so they live in `content/guides.ts` (`guides`, `guideBySlug`) instead.
7. **Write the component** in the right `pages/<role>/` folder: `pages/customer/GuidePage.tsx`.
   Link to it from somewhere: `components/home/GuidesSection.tsx` calls `openGuide`.
8. **Style it** in `styles/global.css` with prefixed classes (`.guide`, `.guide-photo`), after
   searching for clashes.
9. **Test it:** routes (`utils/guideRoutes.test.ts`), content (`content/guides.test.ts`), the
   component (`pages/customer/GuidePage.test.ts`, `components/home/GuidesSection.test.ts`).
10. **Check before the PR:** `npm run typecheck`, `npm test`, `npm run build`, then click
    through it in `npm run dev`, including Back, Forward and a reload.

## 9. Who built what

From git history (most commits per area) and the Jira board. Ask these people first.

| Area | Main contributors |
|---|---|
| Navigation and `App.tsx` page switching | Rayen Tabassi, Baran Aksoy |
| Sign-in, sign-up, `auth/`, `lib/api.ts` | Emre Tutal, Yiğit Turan |
| Shop and product list | Emre Tutal, Naz Üstün |
| Product detail page | Baran Aksoy, Rayen Tabassi |
| Cart | Baran Aksoy, Emre Tutal |
| Checkout | Rayen Tabassi, Emre Tutal, Baran Aksoy |
| Order history (`orderApi.ts`, `Orders.tsx`) | Sezgin Berk Özer, Baran Aksoy |
| Reviews and the review queue | Baran Aksoy |
| Invoices and deliveries | Rayen Tabassi |
| Product manager: product photos (Products & media page, Supabase Storage) | Emre Tutal |
| Product manager: product and stock management | Sezgin Berk Özer's catalogue management is in PR #43 |
| Sales manager: invoices by date range, revenue and profit chart | Baran Aksoy |
| Sales manager: pricing and discounts | planned page for now; open Jira card (Yiğit Turan) |
| Wishlist and discount notifications | Baran Aksoy |
| Live support, support desk, Rally assistant | Rayen Tabassi |
| Home page sections, guides | Rayen Tabassi, Emre Tutal |
| Layout, shared UI and `global.css` | Rayen Tabassi, Emre Tutal, Baran Aksoy |
