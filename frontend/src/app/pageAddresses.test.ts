import {
  Children, createElement, type DependencyList, type EffectCallback, isValidElement, type ReactNode, useState,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { assert, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import type { SessionUser } from "../auth/types";
import { Header } from "../components/layout/Header";
import { AuthPage } from "../pages/auth/AuthPage";
import { Home } from "../pages/customer/Home";
import { ProductDetail } from "../pages/customer/ProductDetail";
import { Shop } from "../pages/customer/Shop";
import type { Role } from "../types/models";
import { productStub } from "../utils/productStub";
import type { View } from "./navigation";

/**
 * SCRUM-52. Every page has its own address, so a reload, browser Back and a shared link open the
 * same page. These tests run the App's own effects with a small fake browser history.
 */
type AppEffect = { run: EffectCallback; dependencies?: DependencyList };

const auth = vi.hoisted(() => ({ user: null as SessionUser | null, loading: false }));
const mount = vi.hoisted(() => ({ effects: null as AppEffect[] | null }));
vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  useEffect(run: EffectCallback, dependencies?: DependencyList) {
    mount.effects?.push({ run, dependencies });
  },
}));
vi.mock("../auth/AuthProvider", () => ({ useAuth: () => auth }));
vi.mock("../components/support/useSupportList", () => ({
  useSupportList: () => ({ conversations: [], reload: () => undefined }),
}));
vi.mock("../lib/supabase", () => ({ supabase: {} }));

/** Opens the store at the last of these addresses; the others are behind it in the history. */
function openAt(...paths: string[]) {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("These tests are offline")));
  const entries = paths.map((pathname) => ({ pathname, state: {} as unknown }));
  let current = entries.length - 1;
  const events = new EventTarget();
  const location = { pathname: entries[current].pathname, search: "" };
  const history = {
    get state() { return entries[current].state; },
    replaceState(state: unknown, _title: string, path = location.pathname) {
      entries[current] = { pathname: path, state };
      location.pathname = path;
    },
    pushState(state: unknown, _title: string, path: string) {
      entries.splice(++current, entries.length, { pathname: path, state });
      location.pathname = path;
    },
    back() {
      assert(current > 0, "Expected an earlier history entry");
      location.pathname = entries[--current].pathname;
      events.dispatchEvent(Object.assign(new Event("popstate"), { state: entries[current].state }));
    },
  };
  vi.stubGlobal("window", {
    location,
    history,
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    clearTimeout: vi.fn(),
    setTimeout: vi.fn(() => 0),
    scrollTo: vi.fn(),
    matchMedia: () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
  });
  vi.stubGlobal("document", { getElementById: () => null, documentElement: { scrollHeight: 0 } });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  return { location, history };
}

function signIn(role: Role) {
  auth.user = {
    id: `signed-in-${role}`,
    name: "Test account",
    email: "account@example.test",
    role,
    taxId: null,
    homeAddress: null,
  };
  return auth.user;
}

type Step = (app: ReactNode) => void;

/** Renders the App, runs its effects until they settle, then takes each step the same way. */
function run(...steps: Step[]) {
  const active: Array<AppEffect & { cleanup: ReturnType<EffectCallback> }> = [];
  let shown: ReactNode = null;
  function AppWithEffects() {
    const [, rerender] = useState(0);
    const effects: AppEffect[] = [];
    mount.effects = effects;
    try {
      shown = App();
    } finally {
      mount.effects = null;
    }
    let ran = false;
    effects.forEach((effect, index) => {
      const before = active[index];
      const now = effect.dependencies;
      if (now && before?.dependencies?.length === now.length &&
        now.every((value, i) => Object.is(value, before.dependencies?.[i]))) return;
      before?.cleanup?.();
      active[index] = { ...effect, cleanup: effect.run() };
      ran = true;
    });
    const step = ran ? undefined : steps.shift();
    step?.(shown);
    if (ran || step) rerender((value) => value + 1);
    return shown;
  }
  try {
    return renderToStaticMarkup(createElement(AppWithEffects));
  } finally {
    active.forEach(({ cleanup }) => cleanup?.());
  }
}

function propsOf<Props>(app: ReactNode, component: (props: Props) => ReactNode): Props {
  const find = (node: ReactNode): Props | undefined => {
    if (!isValidElement<{ children?: ReactNode }>(node)) return undefined;
    if (node.type === component) return node.props as Props;
    return Children.toArray(node.props.children).map(find).find(Boolean);
  };
  const props = find(app);
  assert(props, `Expected the App to show ${component.name}`);
  return props;
}

const go = (view: View): Step => (app) => propsOf(app, Header).navigate(view);
/** Runs the steps and tells which page the App shows at the end. */
function pageAfter(...steps: Step[]) {
  let view: View | "login" | undefined;
  run(...steps, (app) => {
    view = isValidElement<{ children?: ReactNode }>(app) && hasLogin(app) ? "login" : propsOf(app, Header).view;
  });
  return view;
}
function hasLogin(app: ReactNode) {
  try {
    propsOf(app, AuthPage);
    return true;
  } catch {
    return false;
  }
}

beforeEach(() => {
  auth.user = null;
});

describe("a reload or a shared link opens the same page", () => {
  it.each<[string, View]>([
    ["/shop", "shop"],
    ["/products/2", "product"],
    ["/cart", "cart"],
    ["/checkout", "checkout"],
    ["/wishlist", "wishlist"],
    ["/profile", "profile"],
    ["/orders", "orders"],
    ["/returns", "returns"],
  ])("customer on %s", (path, view) => {
    const { location } = openAt(path);
    signIn("Customer");

    expect(pageAfter()).toBe(view);
    expect(location.pathname).toBe(path);
  });

  it.each<[Role, string, View]>([
    ["Product Manager", "/staff/deliveries", "pm-deliveries"],
    ["Product Manager", "/staff/reviews", "pm-reviews"],
    ["Product Manager", "/staff/products", "pm-products"],
    ["Product Manager", "/staff/product-invoices", "pm-invoices"],
    ["Sales Manager", "/staff/overview", "sales-analytics"],
    ["Sales Manager", "/staff/pricing", "sales-pricing"],
    ["Sales Manager", "/staff/invoices", "sales-invoices"],
    ["Sales Manager", "/staff/refunds", "sales-refunds"],
    ["Support Agent", "/staff/support", "support"],
  ])("%s on %s", (role, path, view) => {
    const { location } = openAt(path);
    signIn(role);

    expect(pageAfter()).toBe(view);
    expect(location.pathname).toBe(path);
  });

  it.each(["/shop", "/products/2", "/cart", "/wishlist"])("guest on %s, without signing in", (path) => {
    const { location } = openAt(path);

    expect(pageAfter()).not.toBe("login");
    expect(location.pathname).toBe(path);
  });
});

describe("a page someone cannot use", () => {
  it.each([
    "/checkout", "/profile", "/orders", "/staff/products", "/staff/pricing",
  ])("asks a guest who opens %s to sign in", (path) => {
    const { location } = openAt(path);

    expect(pageAfter()).toBe("login");
    expect(location.pathname).toBe("/auth");
  });

  it("takes a guest who opens a staff address and does not sign in to the home page", () => {
    const { location } = openAt("/staff/products");

    expect(pageAfter((app) => propsOf(app, AuthPage).onCancel())).toBe("home");
    expect(location.pathname).toBe("/");
  });

  it("sends a customer who opens a staff address home", () => {
    const { location } = openAt("/staff/pricing");
    signIn("Customer");

    expect(pageAfter()).toBe("home");
    expect(location.pathname).toBe("/");
  });

  it.each<[Role, string, View, string]>([
    ["Product Manager", "/staff/pricing", "pm-deliveries", "/staff/deliveries"],
    ["Sales Manager", "/staff/products", "sales-analytics", "/staff/overview"],
    ["Support Agent", "/cart", "support", "/staff/support"],
  ])("sends the %s who opens %s to their own dashboard", (role, path, view, dashboard) => {
    const { location } = openAt(path);
    signIn(role);

    expect(pageAfter()).toBe(view);
    expect(location.pathname).toBe(dashboard);
  });
});

/**
 * Both forms of the login page. The login form signs in at once. The sign-up form only sends an
 * email: its link signs in from another tab, and this tab follows.
 */
const waysToSignIn: Array<[string, (role: Role) => Step]> = [
  ["with the login form", (role) => (app) => propsOf(app, AuthPage).onAuthenticated(signIn(role))],
  ["from another tab, as after signing up", (role) => () => void signIn(role)],
];

describe.each(waysToSignIn)("a guest who signs in %s", (_way, signInAs) => {
  it.each<[Role, string, View]>([
    ["Customer", "/checkout", "checkout"],
    ["Product Manager", "/staff/products", "pm-products"],
    ["Sales Manager", "/staff/pricing", "sales-pricing"],
  ])("goes back to the page they opened: %s on %s", (role, path, view) => {
    const { location } = openAt(path);

    expect(pageAfter(signInAs(role))).toBe(view);
    expect(location.pathname).toBe(path);
  });

  it.each<[Role, string, View, string]>([
    ["Customer", "/staff/products", "home", "/"],
    ["Product Manager", "/staff/pricing", "pm-deliveries", "/staff/deliveries"],
    ["Sales Manager", "/staff/products", "sales-analytics", "/staff/overview"],
    ["Support Agent", "/checkout", "support", "/staff/support"],
  ])("goes to their own first page when the role cannot use the page: %s on %s", (role, path, view, own) => {
    const { location } = openAt(path);

    expect(pageAfter(signInAs(role))).toBe(view);
    expect(location.pathname).toBe(own);
  });

  // The way back is a page name that the App keeps. It is never read from the address.
  it.each([
    ["/auth", "?returnTo=https://evil.example/"],
    ["/auth", "?returnTo=//evil.example/staff/products"],
    ["//evil.example/staff/products", ""],
  ])("stays in the store after opening %s%s", (pathname, search) => {
    const { location } = openAt(pathname);
    location.search = search;

    expect(pageAfter(go("login"), signInAs("Product Manager"))).toBe("pm-deliveries");
    expect(location.pathname).toBe("/staff/deliveries");
  });
});

describe("browser Back", () => {
  it("goes from checkout to the cart, and from the cart to the product", () => {
    const { location, history } = openAt("/products/2");
    signIn("Customer");
    const seen: string[] = [];
    const back: Step = () => {
      history.back();
      seen.push(location.pathname);
    };

    expect(pageAfter(go("cart"), go("checkout"), back, back)).toBe("product");
    expect(seen).toEqual(["/cart", "/products/2"]);
  });

  it("goes from the invoice of a new order to the cart, not to the payment form", () => {
    const { location, history } = openAt("/cart");
    signIn("Customer");

    expect(pageAfter(go("checkout"), go("invoice"), () => history.back())).toBe("cart");
    expect(location.pathname).toBe("/cart");
  });

  it("does not open the page of the staff member who used this tab before", () => {
    const { location, history } = openAt("/staff/pricing", "/staff/deliveries");
    signIn("Product Manager");

    expect(pageAfter(() => history.back())).toBe("pm-deliveries");
    expect(location.pathname).toBe("/staff/deliveries");
  });

  it("does not open a staff page for a guest or a customer", () => {
    for (const role of [null, "Customer"] as const) {
      const { location, history } = openAt("/staff/pricing", "/");
      auth.user = null;
      if (role) signIn(role);

      expect(pageAfter(() => history.back())).toBe("home");
      expect(location.pathname).toBe("/");
    }
  });

  it("keeps checkout open for a guest, with its own way to sign in", () => {
    const { location, history } = openAt("/checkout", "/");

    const markup = run(() => history.back());

    expect(markup).toContain("Sign in to continue");
    expect(location.pathname).toBe("/checkout");
  });
});

it("gives every opened product its own address, and Back opens the one before", () => {
  const { location, history } = openAt("/");
  const seen: string[] = [];
  const open = (id: string): Step => (app) => {
    propsOf(app, Home).openProduct(productStub({ id, name: "", price: 0, image: "" }));
    seen.push(location.pathname);
  };

  let shown: string | undefined;
  run(open("2"), go("home"), open("7"), () => history.back(), () => history.back(), (app) => {
    shown = String(propsOf(app, ProductDetail).product.id);
  });

  expect(seen).toEqual(["/products/2", "/products/7"]);
  expect(location.pathname).toBe("/products/2");
  expect(shown).toBe("2");
});

it("returns to the same search in the shop after looking at a product", () => {
  const { location, history } = openAt("/");
  const shop = { category: "running", search: "nike", sort: "price-asc" as const };
  let restored: unknown;

  run(
    go("shop"),
    (app) => propsOf(app, Shop).openProduct(productStub({ id: "2", name: "", price: 0, image: "" }), shop),
    () => history.back(),
    (app) => {
      const { initialCategory, initialSearch, initialSort } = propsOf(app, Shop);
      restored = { category: initialCategory, search: initialSearch, sort: initialSort };
    },
  );

  expect(location.pathname).toBe("/shop");
  expect(restored).toEqual(shop);
});

it("keeps the address of the product when another tab signs in", () => {
  const { location } = openAt("/products/2");

  expect(pageAfter(go("login"), () => void signIn("Customer"))).toBe("product");
  expect(location.pathname).toBe("/products/2");
});

it("keeps the address of the product after signing in from it", () => {
  const { location } = openAt("/products/2");

  const view = pageAfter(go("login"), (app) => propsOf(app, AuthPage).onAuthenticated(signIn("Customer")));

  expect(view).toBe("product");
  expect(location.pathname).toBe("/products/2");
});

it("goes back to the product when a guest cancels signing in from it", () => {
  const { location } = openAt("/products/2");

  expect(pageAfter(go("login"), (app) => propsOf(app, AuthPage).onCancel())).toBe("product");
  expect(location.pathname).toBe("/products/2");
});
