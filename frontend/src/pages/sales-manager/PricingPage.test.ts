import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../lib/api";
import { applyDiscount, fetchPricing, updatePricing } from "../../services/pricingApi";
import type { PricingProduct } from "../../utils/pricing";
import { Pricing } from "./Pricing";

/**
 * SCRUM-151. What the sales manager can do on the Prices & discounts page once it is open:
 * load, search, edit a row, discount several products, and recover from a failed save.
 *
 * The tests run without a browser, so the page's hooks keep their state in `hooks.page` and the
 * tests call the same onChange, onClick and onSubmit handlers that the browser would.
 */
type Cleanup = void | (() => void);
interface HookPage {
  slots: unknown[];
  next: number;
  effects: (() => void)[];
}
interface EffectSlot {
  deps?: readonly unknown[];
  cleanup?: Cleanup;
}

const hooks = vi.hoisted(() => ({ page: null as HookPage | null }));

vi.mock("react", async (importOriginal) => {
  const real = await importOriginal<typeof import("react")>();
  function slot<T>(page: HookPage, create: () => T): T {
    const index = page.next++;
    if (!(index in page.slots)) page.slots[index] = create();
    return page.slots[index] as T;
  }
  function effect(page: HookPage, run: () => Cleanup, deps?: readonly unknown[]) {
    const saved = slot<EffectSlot>(page, () => ({}));
    if (saved.deps && deps?.every((dep, index) => Object.is(dep, saved.deps![index]))) return;
    saved.deps = deps;
    page.effects.push(() => {
      saved.cleanup?.();
      saved.cleanup = run();
    });
  }
  return {
    ...real,
    useState(initial: unknown) {
      if (!hooks.page) return real.useState(initial);
      const state = slot(hooks.page, () => ({
        value: typeof initial === "function" ? (initial as () => unknown)() : initial,
      }));
      const set = (next: unknown) => {
        state.value = typeof next === "function" ? (next as (current: unknown) => unknown)(state.value) : next;
      };
      return [state.value, set];
    },
    useRef(initial: unknown) {
      return hooks.page ? slot(hooks.page, () => ({ current: initial })) : real.useRef(initial);
    },
    useMemo(create: () => unknown, deps: readonly unknown[]) {
      return hooks.page ? create() : real.useMemo(create, deps);
    },
    useEffect(run: () => Cleanup, deps?: readonly unknown[]) {
      return hooks.page ? effect(hooks.page, run, deps) : real.useEffect(run, deps);
    },
    useLayoutEffect(run: () => Cleanup, deps?: readonly unknown[]) {
      return hooks.page ? effect(hooks.page, run, deps) : real.useLayoutEffect(run, deps);
    },
  };
});
vi.mock("../../lib/supabase", () => ({ supabase: {} }));
vi.mock("../../services/pricingApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../services/pricingApi")>()),
  fetchPricing: vi.fn(),
  updatePricing: vi.fn(),
  applyDiscount: vi.fn(),
}));

const product = (id: string, name: string, overrides: Partial<PricingProduct> = {}): PricingProduct => ({
  id,
  name,
  model: `M-${id}`,
  category: "Running",
  stock: 4,
  isActive: true,
  price: 100,
  discountRate: 0,
  salePrice: 100,
  cost: 40,
  ...overrides,
});
const SHOE = product("1", "Trail Shoe");
const SOCKS = product("2", "Trail Socks", { price: 20, salePrice: 20 });
const BALL = product("3", "Match Ball", { price: 50, discountRate: 10, salePrice: 45 });

type Props = Record<string, unknown> & { children?: ReactNode };
type Host = ReactElement<Props>;

/** Every HTML element the tree would draw. The page's own components use no hooks of their own. */
function hostElements(node: ReactNode): Host[] {
  return Children.toArray(node).flatMap((child) => {
    if (!isValidElement<Props>(child)) return [];
    if (typeof child.type === "function") {
      return hostElements((child.type as (props: Props) => ReactNode)(child.props));
    }
    const inside = hostElements(child.props.children);
    return typeof child.type === "string" ? [child, ...inside] : inside;
  });
}

function textOf(node: ReactNode): string {
  return Children.toArray(node)
    .map((child) => {
      if (!isValidElement<Props>(child)) return String(child);
      if (typeof child.type === "function") {
        return textOf((child.type as (props: Props) => ReactNode)(child.props));
      }
      return textOf(child.props.children);
    })
    .join("");
}

function openPage() {
  const notify = vi.fn();
  const page: HookPage = { slots: [], next: 0, effects: [] };

  function draw(): ReactNode {
    hooks.page = page;
    page.next = 0;
    let tree: ReactNode;
    try {
      tree = Pricing({ notify, userId: "manager" });
    } finally {
      hooks.page = null;
    }
    page.effects.splice(0).forEach((run) => run());
    return tree;
  }
  const all = () => hostElements(draw());
  const named = (name: string) =>
    all().filter(({ type, props }) => props["aria-label"] === name || (type === "button" && textOf(props.children) === name));
  function control(name: string): Host {
    const found = named(name);
    if (found.length !== 1) throw new Error(`Expected one "${name}", found ${found.length}`);
    return found[0];
  }
  /** A browser sends no events from a disabled control, so neither do the tests. */
  function fire(name: string, handler: string, event: unknown) {
    const { props } = control(name);
    if (props.disabled) throw new Error(`"${name}" is disabled`);
    (props[handler] as (event: unknown) => void)(event);
  }

  draw();
  return {
    notify,
    text: () => textOf(draw()),
    has: (name: string) => named(name).length > 0,
    prop: (name: string, key: string) => control(name).props[key],
    rows: () => all().filter(({ type }) => type === "b").map(({ props }) => textOf(props.children)).filter((text) => !text.startsWith("$")),
    alerts: () => all().filter(({ props }) => props.role === "alert").map(({ props }) => textOf(props.children)),
    type: (name: string, value: string) => fire(name, "onChange", { target: { value } }),
    tick: (name: string, checked = true) => fire(name, "onChange", { target: { checked } }),
    click: (name: string) => fire(name, "onClick", {}),
    search(value: string) {
      const input = all().find(({ props }) => props.type === "search")!;
      (input.props.onChange as (event: unknown) => void)({ target: { value } });
    },
    submitBulk() {
      if (control("Apply").props.disabled) throw new Error('"Apply" is disabled');
      const preventDefault = vi.fn();
      fire("Discount for the selected products", "onSubmit", { preventDefault });
      expect(preventDefault).toHaveBeenCalledOnce();
    },
    leave: () => page.slots.forEach((slot) => (slot as EffectSlot).cleanup?.()),
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

async function openList(products: PricingProduct[] = [SHOE, SOCKS, BALL]) {
  vi.mocked(fetchPricing).mockResolvedValue(products);
  const page = openPage();
  await settle();
  return page;
}

/** A request the test answers when it wants to. */
function pending<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const price = (name: string, id: string) => `Price of ${name} (M-${id}) in dollars`;
const discount = (name: string, id: string) => `Discount of ${name} (M-${id}) in percent`;

beforeEach(() => {
  vi.mocked(fetchPricing).mockReset();
  vi.mocked(updatePricing).mockReset();
  vi.mocked(applyDiscount).mockReset();
});

describe("loading the price list (SCRUM-151)", () => {
  it("loads the signed-in manager's list once and shows every product", async () => {
    const page = await openList();

    expect(page.rows()).toEqual(["Trail Shoe", "Trail Socks", "Match Ball"]);
    expect(page.text()).not.toContain("Loading the price list");
    expect(fetchPricing).toHaveBeenCalledExactlyOnceWith("manager");
  });

  it("says so when there are no products", async () => {
    const page = await openList([]);

    expect(page.text()).toContain("There are no products yet.");
    expect(page.has("Select every product shown")).toBe(false);
  });

  it.each([
    ["the server's message", new ApiError(403, "Only sales managers can do this."), "Only sales managers can do this."],
    ["a plain message", new Error("socket closed"), "Could not load the price list. Please try again."],
  ])("shows %s when loading fails", async (_case, error, message) => {
    vi.mocked(fetchPricing).mockRejectedValue(error);
    const page = openPage();
    await settle();

    expect(page.alerts()).toEqual([message]);
  });

  it("loads again with Try again after a failure", async () => {
    vi.mocked(fetchPricing).mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce([SHOE]);
    const page = openPage();
    await settle();

    page.click("Try again");
    expect(page.text()).toContain("Loading the price list");
    await settle();

    expect(page.rows()).toEqual(["Trail Shoe"]);
    expect(page.alerts()).toEqual([]);
    expect(fetchPricing).toHaveBeenCalledTimes(2);
  });
});

describe("searching the price list (SCRUM-151)", () => {
  it("narrows the rows by name or model and brings them back when cleared", async () => {
    const page = await openList();

    page.search("trail");
    expect(page.rows()).toEqual(["Trail Shoe", "Trail Socks"]);
    page.search("m-3");
    expect(page.rows()).toEqual(["Match Ball"]);
    page.search("");
    expect(page.rows()).toHaveLength(3);
  });

  it("names the search when nothing matches", async () => {
    const page = await openList();

    page.search("  tennis ");

    expect(page.text()).toContain("No product matches “tennis”.");
  });
});

describe("changing one product (SCRUM-151)", () => {
  it("previews a new price and discount before anything is sent", async () => {
    const page = await openList([SHOE]);

    page.type(price("Trail Shoe", "1"), "80");
    page.type(discount("Trail Shoe", "1"), "25");

    expect(page.text()).toContain("Was $80.00$60.00");
    expect(updatePricing).not.toHaveBeenCalled();
  });

  it("sends only the changed field, then shows the saved row and a toast", async () => {
    vi.mocked(updatePricing).mockResolvedValue({ ...SHOE, discountRate: 20, salePrice: 80 });
    const page = await openList();

    page.type(discount("Trail Shoe", "1"), "20");
    page.click("Save Trail Shoe (M-1)");
    await settle();

    expect(updatePricing).toHaveBeenCalledExactlyOnceWith("1", { discountRate: 20 }, "manager");
    expect(page.prop(discount("Trail Shoe", "1"), "value")).toBe("20");
    expect(page.prop("Save Trail Shoe (M-1)", "disabled")).toBe(true);
    expect(page.notify).toHaveBeenCalledExactlyOnceWith("Discount saved.");
  });

  it("keeps what was typed in the other rows", async () => {
    vi.mocked(updatePricing).mockResolvedValue({ ...SHOE, price: 90, salePrice: 90 });
    const page = await openList();

    page.type(price("Trail Shoe", "1"), "90");
    page.type(price("Trail Socks", "2"), "18.50");
    page.click("Save Trail Shoe (M-1)");
    await settle();

    expect(page.prop(price("Trail Shoe", "1"), "value")).toBe("90.00");
    expect(page.prop(price("Trail Socks", "2"), "value")).toBe("18.50");
    expect(page.prop("Save Trail Socks (M-2)", "disabled")).toBe(false);
  });

  it.each([
    ["price", price("Trail Shoe", "1"), "12.345"],
    ["price", price("Trail Shoe", "1"), ""],
    ["discount", discount("Trail Shoe", "1"), "100"],
    ["discount", discount("Trail Shoe", "1"), "-5"],
  ])("marks a bad %s, hides the preview and blocks Save (%s: %j)", async (_field, input, value) => {
    const page = await openList([SHOE]);

    page.type(input, value);

    expect(page.prop(input, "aria-invalid")).toBe(true);
    expect(page.text()).toContain("Check the values");
    expect(page.prop("Save Trail Shoe (M-1)", "disabled")).toBe(true);
  });

  it("keeps the typed value after a failed save, explains it, and clears the error on the next try", async () => {
    vi.mocked(updatePricing).mockRejectedValueOnce(new Error("offline"));
    const page = await openList();

    page.type(price("Trail Shoe", "1"), "90");
    page.click("Save Trail Shoe (M-1)");
    await settle();

    const message = "Could not save Trail Shoe. Please try again.";
    expect(page.alerts()).toEqual([message]);
    expect(page.notify).toHaveBeenCalledExactlyOnceWith(message, "warning");
    expect(page.prop(price("Trail Shoe", "1"), "value")).toBe("90");

    vi.mocked(updatePricing).mockResolvedValueOnce({ ...SHOE, price: 90, salePrice: 90 });
    page.click("Save Trail Shoe (M-1)");
    await settle();

    expect(page.alerts()).toEqual([]);
    expect(page.notify).toHaveBeenLastCalledWith("Price saved.");
  });

  it("locks every control while a save is on its way, so nothing is sent twice", async () => {
    const save = pending<PricingProduct>();
    vi.mocked(updatePricing).mockReturnValue(save.promise);
    const page = await openList();
    page.type(price("Trail Shoe", "1"), "90");
    page.type(price("Trail Socks", "2"), "18");

    page.click("Save Trail Shoe (M-1)");

    const controls = ["Save Trail Shoe (M-1)", "Save Trail Socks (M-2)", price("Match Ball", "3"), "Select every product shown"];
    expect(controls.map((name) => page.prop(name, "disabled"))).toEqual([true, true, true, true]);

    save.resolve({ ...SHOE, price: 90, salePrice: 90 });
    await settle();
    expect(page.prop("Save Trail Socks (M-2)", "disabled")).toBe(false);
  });

  it.each(["succeeds", "fails"])("shows no toast when a save %s after the manager left the page", async (outcome) => {
    const save = pending<PricingProduct>();
    vi.mocked(updatePricing).mockReturnValue(save.promise);
    const page = await openList();
    page.type(price("Trail Shoe", "1"), "90");
    page.click("Save Trail Shoe (M-1)");

    page.leave();
    if (outcome === "succeeds") save.resolve({ ...SHOE, price: 90, salePrice: 90 });
    else save.reject(new Error("offline"));
    await settle();

    expect(page.notify).not.toHaveBeenCalled();
  });
});

describe("discounting several products (SCRUM-151)", () => {
  const bulk = "Discount for the selected products";
  const rate = "Discount in percent";

  it("shows the discount form only while a product is selected, with the count", async () => {
    const page = await openList();
    expect(page.has(bulk)).toBe(false);

    page.tick("Select Trail Shoe (M-1)");
    page.tick("Select Match Ball (M-3)");
    expect(page.text()).toContain("% discount to 2 selected");

    page.tick("Select Trail Shoe (M-1)", false);
    page.tick("Select Match Ball (M-3)", false);
    expect(page.has(bulk)).toBe(false);
  });

  it("applies one discount to the selected products, then clears the selection", async () => {
    vi.mocked(applyDiscount).mockResolvedValue([
      { ...SHOE, discountRate: 15, salePrice: 85 },
      { ...BALL, discountRate: 15, salePrice: 42.5 },
    ]);
    const page = await openList();
    page.tick("Select Trail Shoe (M-1)");
    page.tick("Select Match Ball (M-3)");

    page.type(rate, "15");
    page.submitBulk();
    await settle();

    expect(applyDiscount).toHaveBeenCalledExactlyOnceWith(["1", "3"], 15, "manager");
    expect(page.notify).toHaveBeenCalledExactlyOnceWith("Discount saved on 2 products.");
    expect(page.prop(discount("Match Ball", "3"), "value")).toBe("15");
    expect(page.prop(discount("Trail Socks", "2"), "value")).toBe("0");
    expect(page.has(bulk)).toBe(false);
  });

  it("removes the discount with a rate of 0", async () => {
    vi.mocked(applyDiscount).mockResolvedValue([{ ...BALL, discountRate: 0, salePrice: 50 }]);
    const page = await openList();
    page.tick("Select Match Ball (M-3)");

    page.click("Remove discount");
    await settle();

    expect(applyDiscount).toHaveBeenCalledExactlyOnceWith(["3"], 0, "manager");
    expect(page.prop(discount("Match Ball", "3"), "value")).toBe("0");
    expect(page.notify).toHaveBeenCalledExactlyOnceWith("Discount removed.");
  });

  it("never discounts a selected product that the search hides", async () => {
    vi.mocked(applyDiscount).mockResolvedValue([]);
    const page = await openList();
    page.tick("Select Trail Shoe (M-1)");
    page.tick("Select Match Ball (M-3)");

    page.search("trail");
    expect(page.text()).toContain("% discount to 1 selected");
    page.type(rate, "30");
    page.submitBulk();

    expect(applyDiscount).toHaveBeenCalledExactlyOnceWith(["1"], 30, "manager");
  });

  it("selects and clears only the products shown with the checkbox in the header", async () => {
    const page = await openList();
    page.tick("Select Match Ball (M-3)");
    page.search("trail");

    page.tick("Select every product shown");
    expect(page.prop("Select every product shown", "checked")).toBe(true);
    expect(page.text()).toContain("% discount to 2 selected");

    page.tick("Select every product shown", false);
    page.search("");
    expect(page.prop("Select Trail Shoe (M-1)", "checked")).toBe(false);
    expect(page.prop("Select Trail Socks (M-2)", "checked")).toBe(false);
    expect(page.prop("Select Match Ball (M-3)", "checked")).toBe(true);
  });

  it("keeps a typed price but replaces a typed discount with the one applied", async () => {
    vi.mocked(applyDiscount).mockResolvedValue([{ ...SHOE, discountRate: 15, salePrice: 85 }]);
    const page = await openList();
    page.type(price("Trail Shoe", "1"), "90");
    page.type(discount("Trail Shoe", "1"), "5");
    page.tick("Select Trail Shoe (M-1)");

    page.type(rate, "15");
    page.submitBulk();
    await settle();

    expect(page.prop(price("Trail Shoe", "1"), "value")).toBe("90");
    expect(page.prop(discount("Trail Shoe", "1"), "value")).toBe("15");
  });

  it.each([
    ["", false],
    ["100", true],
    ["5.555", true],
    ["abc", true],
  ])("blocks Apply for the discount %j", async (value, invalid) => {
    const page = await openList();
    page.tick("Select Trail Shoe (M-1)");

    page.type(rate, value);

    expect(page.prop("Apply", "disabled")).toBe(true);
    expect(page.prop(rate, "aria-invalid")).toBe(invalid);
  });

  it("keeps the selection and the discount after a failure, so the manager can try again", async () => {
    vi.mocked(applyDiscount).mockRejectedValue(new ApiError(404, "One or more products were not found. Nothing was changed."));
    const page = await openList();
    page.tick("Select Trail Shoe (M-1)");
    page.tick("Select Trail Socks (M-2)");
    page.type(rate, "15");

    page.submitBulk();
    await settle();

    expect(page.alerts()).toEqual(["One or more products were not found. Nothing was changed."]);
    expect(page.text()).toContain("% discount to 2 selected");
    expect(page.prop(rate, "value")).toBe("15");
    expect(page.prop(discount("Trail Shoe", "1"), "value")).toBe("0");
    expect(page.prop("Apply", "disabled")).toBe(false);
  });
});
