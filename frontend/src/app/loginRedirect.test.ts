import { createElement, type EffectCallback, useRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import App from "../App";
import type { SessionUser } from "../auth/types";
import type { Role } from "../types/models";
import { type View, ownPath, replaceSignedInLogin, roleDefaults, roleNav } from "./navigation";

const auth = vi.hoisted(() => ({ user: null as SessionUser | null, loading: false }));
const mount = vi.hoisted(() => ({ effects: null as EffectCallback[] | null }));
vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  useEffect(effect: EffectCallback) {
    mount.effects?.push(effect);
  },
}));
vi.mock("../auth/AuthProvider", () => ({ useAuth: () => auth }));
vi.mock("../components/support/useSupportList", () => ({
  useSupportList: () => ({ conversations: [], reload: () => undefined }),
}));
vi.mock("../lib/supabase", () => ({ supabase: {} }));

function openPage(pathname = "/auth", state?: unknown) {
  const location = { pathname, search: "" };
  const history = {
    state,
    replaceState: vi.fn((_state: unknown, _title: string, path: string) => {
      location.pathname = path;
    }),
    pushState: vi.fn(),
  };
  vi.stubGlobal("window", {
    location,
    history,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    clearTimeout,
    matchMedia: () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
  });
  return { location, history };
}

function signInAs(role: Role) {
  auth.user = {
    id: "signed-in",
    name: "Test account",
    email: "account@example.test",
    role,
    taxId: null,
    homeAddress: null,
  };
}

/** `strict` runs the mount effects, their cleanups, then the same effects again, like StrictMode. */
function renderAppAfterMount(strict = false) {
  function AppWithMountEffects() {
    const mounted = useRef(false);
    const effects: EffectCallback[] = [];
    let app;
    mount.effects = effects;
    try {
      app = App();
    } finally {
      mount.effects = null;
    }
    // Run the App's initial effects in the server test renderer so React applies their state updates.
    if (!mounted.current) {
      mounted.current = true;
      const rounds = strict ? 2 : 1;
      for (let round = 0; round < rounds; round += 1) {
        const cleanups = effects.map((effect) => effect());
        cleanups.forEach((cleanup) => cleanup?.());
      }
    }
    return app;
  }
  return renderToStaticMarkup(createElement(AppWithMountEffects));
}

it("opens home and replaces a signed-in customer's login entry", () => {
  const { location, history } = openPage();
  signInAs("Customer");

  const markup = renderAppAfterMount();

  expect(markup).toContain("header--home");
  expect(markup).not.toContain("Welcome back");
  expect(location.pathname).toBe("/");
  expect(history.replaceState).toHaveBeenCalledOnce();
  expect(history.pushState).not.toHaveBeenCalled();
});

it.each<Role>(["Product Manager", "Sales Manager", "Support Agent"])(
  "opens the %s dashboard and replaces the login entry",
  (role) => {
    const { location, history } = openPage();
    signInAs(role);
    const label = roleNav[role].find(([, view]) => view === roleDefaults[role])?.[0];

    const markup = renderAppAfterMount();

    expect(markup).toContain(`aria-current="page">${label}</button>`);
    expect(markup).not.toContain("Welcome back");
    expect(location.pathname).toBe(ownPath(roleDefaults[role]));
    expect(history.replaceState).toHaveBeenCalledOnce();
    expect(history.pushState).not.toHaveBeenCalled();
  },
);

it.each<[Role, View, View]>([
  ["Customer", "checkout", "checkout"],
  ["Customer", "invoice", "orders"],
  ["Customer", "pm-reviews", roleDefaults.Customer],
  ["Product Manager", "pm-reviews", "pm-reviews"],
  ["Product Manager", "checkout", roleDefaults["Product Manager"]],
  ["Product Manager", "invoice", roleDefaults["Product Manager"]],
  ["Sales Manager", "pm-reviews", roleDefaults["Sales Manager"]],
])("resolves %s returning to %s as %s", (role, from, to) => {
  openPage();
  expect(replaceSignedInLogin(role, from, null)).toBe(to);
});

it("sends staff on a customer invoice history entry to their dashboard", () => {
  openPage("/", { invoice: { id: "27", customerId: "95ced988-65b3-4fef-a431-04ba3b3992cc" } });
  signInAs("Product Manager");

  const initial = renderToStaticMarkup(createElement(App));
  const mounted = renderAppAfterMount();

  expect(initial).not.toContain("find that invoice");
  expect(mounted).toContain('aria-current="page">Deliveries</button>');
});

it("keeps the address of a customer's support request", () => {
  const { location } = openPage();

  expect(replaceSignedInLogin("Customer", "support-request", 42)).toBe("support-request");
  expect(location.pathname).toBe("/support/requests/42");
});

it.each<[View, string]>([
  ["orders", "/orders"],
  ["returns", "/returns"],
])("brings a customer who signed in back to %s at %s", (view, path) => {
  const { location } = openPage();

  expect(replaceSignedInLogin("Customer", view, null)).toBe(view);
  expect(location.pathname).toBe(path);
});

it.each([
  ["/orders", "My orders"],
  ["/returns", "My returns"],
])("keeps a signed-in customer on %s after a reload", (pathname, heading) => {
  const { location, history } = openPage(pathname);
  signInAs("Customer");

  expect(renderAppAfterMount()).toContain(`<h1>${heading}</h1>`);
  expect(location.pathname).toBe(pathname);
  expect(history.replaceState).not.toHaveBeenCalled();
  expect(history.pushState).not.toHaveBeenCalled();
});

it.each([
  ["/orders", false],
  ["/returns", false],
  ["/orders", true],
  ["/returns", true],
])("asks a guest who opens %s to sign in first (effects run twice: %s)", (pathname, strict) => {
  const { location, history } = openPage(pathname);
  auth.user = null;

  expect(renderAppAfterMount(strict)).toContain("Welcome back");
  expect(location.pathname).toBe("/auth");
  expect(history.replaceState).toHaveBeenCalledOnce();
  expect(history.pushState).not.toHaveBeenCalled();
});

it("leaves an address already replaced by fresh login alone", () => {
  const { history } = openPage("/");

  expect(replaceSignedInLogin("Customer", "checkout", null)).toBeNull();
  expect(history.replaceState).not.toHaveBeenCalled();
});

it("keeps login available to a guest", () => {
  const { location, history } = openPage();
  auth.user = null;

  expect(renderAppAfterMount()).toContain("Welcome back");
  expect(location.pathname).toBe("/auth");
  expect(history.replaceState).not.toHaveBeenCalled();
});

it("hides the login form while resolving where a signed-in customer goes", () => {
  openPage();
  signInAs("Customer");

  const markup = renderToStaticMarkup(createElement(App));

  expect(markup).toContain('aria-label="Loading"');
  expect(markup).not.toContain("Welcome back");
});
