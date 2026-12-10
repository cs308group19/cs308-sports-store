import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import App from "../App";
import type { SessionUser } from "../auth/types";
import type { Role } from "../types/models";
import { type View, replaceSignedInLogin, roleDefaults } from "./navigation";

const auth = vi.hoisted(() => ({ user: null as SessionUser | null, loading: false }));
vi.mock("../auth/AuthProvider", () => ({ useAuth: () => auth }));
vi.mock("../lib/supabase", () => ({ supabase: {} }));

function openPage(pathname = "/auth") {
  const location = { pathname, search: "" };
  const history = {
    replaceState: vi.fn((_state: unknown, _title: string, path: string) => {
      location.pathname = path;
    }),
    pushState: vi.fn(),
  };
  vi.stubGlobal("window", { location, history, matchMedia: () => ({ matches: false }) });
  return { location, history };
}

it("replaces the customer's login entry with home", () => {
  const { location, history } = openPage();

  expect(replaceSignedInLogin("Customer", "home", null)).toBe("home");
  expect(location.pathname).toBe("/");
  expect(history.replaceState).toHaveBeenCalledOnce();
  expect(history.pushState).not.toHaveBeenCalled();
});

it.each<Role>(["Product Manager", "Sales Manager", "Support Agent"])(
  "replaces the login entry with the %s dashboard",
  (role) => {
    const { location } = openPage();

    expect(replaceSignedInLogin(role, "home", null)).toBe(roleDefaults[role]);
    expect(location.pathname).toBe("/");
  },
);

it.each<[Role, View, View]>([
  ["Customer", "checkout", "checkout"],
  ["Customer", "pm-reviews", roleDefaults.Customer],
  ["Product Manager", "pm-reviews", "pm-reviews"],
  ["Product Manager", "checkout", roleDefaults["Product Manager"]],
  ["Sales Manager", "pm-reviews", roleDefaults["Sales Manager"]],
])("resolves %s returning to %s as %s", (role, from, to) => {
  openPage();
  expect(replaceSignedInLogin(role, from, null)).toBe(to);
});

it("keeps the address of a customer's support request", () => {
  const { location } = openPage();

  expect(replaceSignedInLogin("Customer", "support-request", 42)).toBe("support-request");
  expect(location.pathname).toBe("/support/requests/42");
});

it("leaves an address already replaced by fresh login alone", () => {
  const { history } = openPage("/");

  expect(replaceSignedInLogin("Customer", "checkout", null)).toBeNull();
  expect(history.replaceState).not.toHaveBeenCalled();
});

it("keeps login available to a guest", () => {
  const { history } = openPage();
  auth.user = null;
  auth.loading = false;

  expect(replaceSignedInLogin(undefined, "home", null)).toBeNull();
  expect(history.replaceState).not.toHaveBeenCalled();
  expect(renderToStaticMarkup(createElement(App))).toContain("Welcome back");
});

it("hides the login form while resolving where a signed-in customer goes", () => {
  openPage();
  auth.user = {
    id: "customer",
    name: "Test customer",
    email: "customer@example.test",
    role: "Customer",
    taxId: null,
    homeAddress: null,
  };

  const markup = renderToStaticMarkup(createElement(App));

  expect(markup).toContain('aria-label="Loading"');
  expect(markup).not.toContain("Welcome back");
});
