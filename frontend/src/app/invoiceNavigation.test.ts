import {
  Children, createElement, type DependencyList, type EffectCallback, isValidElement, type ReactNode, useState,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { assert, expect, it, vi } from "vitest";
import App from "../App";
import type { SessionUser } from "../auth/types";
import { Header } from "../components/layout/Header";
import { AuthPage } from "../pages/auth/AuthPage";
import type { Role } from "../types/models";
import { pageOf } from "./navigation";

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

const customerId = "95ced988-65b3-4fef-a431-04ba3b3992cc";
const invoiceEntry = { invoice: { id: "27", customerId } };

function restoreInvoice() {
  auth.user = null;
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("App navigation tests are offline")));

  const location = { pathname: "/", search: "" };
  const events = new EventTarget();
  const entries: Array<{ pathname: string; state: unknown }> = [{ pathname: "/", state: invoiceEntry }];
  let current = 0;
  const history = {
    get state() { return entries[current].state; },
    replaceState: vi.fn((state: unknown, _title: string, path: string) => {
      entries[current] = { pathname: path, state };
      location.pathname = path;
    }),
    pushState: vi.fn((state: unknown, _title: string, path: string) => {
      entries.splice(++current, entries.length, { pathname: path, state });
      location.pathname = path;
    }),
    back() {
      assert(current > 0, "Expected an earlier history entry");
      const entry = entries[--current];
      location.pathname = entry.pathname;
      events.dispatchEvent(Object.assign(new Event("popstate"), { state: entry.state }));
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

function signInAs(role: Role) {
  const account: SessionUser = {
    id: role === "Customer" ? customerId : "signed-in-staff",
    name: "Test account",
    email: "account@example.test",
    role,
    taxId: null,
    homeAddress: null,
  };
  auth.user = account;
  return account;
}

type AppStep = (app: ReturnType<typeof App>) => void;

function renderAppAfterMount(...steps: AppStep[]) {
  const activeEffects: Array<AppEffect & { cleanup: ReturnType<EffectCallback> }> = [];

  function AppWithMountEffects() {
    const [, rerender] = useState(0);
    const effects: AppEffect[] = [];
    let app;
    mount.effects = effects;
    try {
      app = App();
    } finally {
      mount.effects = null;
    }
    // Keep the App's effects active between interactions in the server test renderer.
    let ranEffect = false;
    effects.forEach((effect, index) => {
      const previous = activeEffects[index];
      const dependencies = effect.dependencies;
      if (dependencies && previous?.dependencies?.length === dependencies.length &&
        dependencies.every((value, i) => Object.is(value, previous.dependencies?.[i]))) return;

      previous?.cleanup?.();
      activeEffects[index] = { ...effect, cleanup: effect.run() };
      ranEffect = true;
    });
    if (ranEffect) {
      rerender((value) => value + 1);
    } else {
      const step = steps.shift();
      if (step) {
        step(app);
        rerender((value) => value + 1);
      }
    }
    return app;
  }

  try {
    return renderToStaticMarkup(createElement(AppWithMountEffects));
  } finally {
    activeEffects.forEach(({ cleanup }) => cleanup?.());
  }
}

function propsFor<Props>(app: ReactNode, component: (props: Props) => ReactNode): Props {
  function find(node: ReactNode): Props | undefined {
    if (!isValidElement<{ children?: ReactNode }>(node)) return;
    if (node.type === component) return node.props as Props;
    for (const child of Children.toArray(node.props.children)) {
      const props = find(child);
      if (props) return props;
    }
  }
  const props = find(app);
  assert(props, `Expected App to render ${component.name}`);
  return props;
}

function openLoginFromInvoice(app: ReturnType<typeof App>) {
  const header = propsFor(app, Header);
  expect(header.view).toBe("invoice");
  header.navigate("login");
}

it("returns staff to their dashboard on browser Back to a customer invoice", () => {
  const { history } = restoreInvoice();
  signInAs("Product Manager");

  const markup = renderAppAfterMount(
    (app) => propsFor(app, Header).navigate("pm-reviews"),
    (app) => {
      expect(propsFor(app, Header).view).toBe("pm-reviews");
      history.back();
    },
  );

  expect(history.state).toEqual(invoiceEntry);
  expect(markup).toContain('aria-current="page">Deliveries</button>');
  expect(markup).not.toContain("find that invoice");
});

it("opens orders when a customer signs back in from an invoice history entry", () => {
  const { location, history } = restoreInvoice();

  const markup = renderAppAfterMount(
    openLoginFromInvoice,
    (app) => {
      expect(location.pathname).toBe("/auth");
      propsFor(app, AuthPage).onAuthenticated(signInAs("Customer"));
    },
  );

  expect(markup).toContain("<h1>My orders</h1>");
  const ordersPath = pageOf({ pathname: "/orders", search: "" }).view === "orders" ? "/orders" : "/";
  expect(history.replaceState).toHaveBeenCalledExactlyOnceWith({}, "", ordersPath);
  expect(location.pathname).toBe(ordersPath);
  expect(history.state).toEqual({});
});

it("returns to the store home when a guest cancels sign-in from an invoice history entry", () => {
  const { location, history } = restoreInvoice();

  const markup = renderAppAfterMount(
    openLoginFromInvoice,
    (app) => {
      expect(location.pathname).toBe("/auth");
      propsFor(app, AuthPage).onCancel();
    },
  );

  expect(markup).toContain("header--home");
  expect(location.pathname).toBe("/");
  expect(history.state).toEqual({});
});
