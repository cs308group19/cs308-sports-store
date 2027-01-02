import type { ProductSort } from "./services/productApi";
import { productStub } from "./utils/productStub";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { OrderHistoryLine } from "./types/orderHistory";
import type { Role, Product, CartView } from "./types/models";
import { ApiError } from "./lib/api";
import { addCartItem, cartErrorMessage, fetchCart, mergeGuestCart, removeCartItem, setCartQuantity } from "./services/cartApi";
import { loginDestination, ownPath, productIdOf, productPath, type View, pageOf, replaceSignedInLogin, roleDefaults, roleNav, staffViews } from "./app/navigation";
import { RallyAssistant } from "./components/assistant/RallyAssistant";
import { firstName } from "./components/assistant/rallyChat";
import { useAuth } from "./auth/AuthProvider";
import type { SessionUser } from "./auth/types";
import { guideBySlug } from "./content/guides";
import { Footer } from "./components/layout/Footer";
import { Header, type HomeSection } from "./components/layout/Header";
import { BrandLogoFlight, type LogoFlight } from "./components/ui/BrandLogoFlight";
import { Button } from "./components/ui/Button";
import { ErrorBoundary } from "./components/ui/ErrorBoundary";
import { Skeleton } from "./components/ui/Skeleton";
import { type Notify, Toast, type ToastContent } from "./components/ui/Toast";
import { AuthPage } from "./pages/auth/AuthPage";
import { Cart } from "./pages/customer/Cart";
import { Checkout } from "./pages/customer/Checkout";
import { DiscountNotices } from "./pages/customer/DiscountNotices";
import { GuidePage } from "./pages/customer/GuidePage";
import { Home } from "./pages/customer/Home";
import { Invoice } from "./pages/customer/Invoice";
import { Orders } from "./pages/customer/Orders";
import { Returns } from "./pages/customer/Returns";
import { ProductDetail } from "./pages/customer/ProductDetail";
import { Profile } from "./pages/customer/Profile";
import { ReviewForm } from "./pages/customer/ReviewForm";
import { Shop } from "./pages/customer/Shop";
import { Wishlist } from "./pages/customer/Wishlist";
import { useDiscountNotices } from "./hooks/useDiscountNotices";
import { useHomeSectionSpy } from "./hooks/useHomeSectionSpy";
import { prefersReducedMotion, REDUCED_MOTION, useMediaQuery } from "./hooks/useMediaQuery";
import { useWishlist } from "./hooks/useWishlist";
import { consumePurchasedStock, rememberPurchasedStock } from "./utils/purchaseFeedback";
import { cartLineKey, createCartQueue, nextCartQuantity } from "./utils/cartUpdates";
import { scrollToSection } from "./utils/scrollToSection";
import { isInWishlist } from "./utils/wishlist";
import { readBrandLogoRect } from "./utils/logoFlight";
import { Deliveries } from "./pages/product-manager/Deliveries";
import { ProductManagement } from "./pages/product-manager/ProductManagement";
import { ReviewQueue } from "./pages/product-manager/ReviewQueue";
import { Analytics } from "./pages/sales-manager/Analytics";
import { Invoices } from "./pages/sales-manager/Invoices";
import { Pricing } from "./pages/sales-manager/Pricing";
import { Refunds } from "./pages/sales-manager/Refunds";
import { SupportDesk } from "./pages/support-agent/SupportDesk";
import { useSupportList } from "./components/support/useSupportList";
import { SupportRequestPage } from "./pages/customer/SupportRequestPage";
import { SupportRequests } from "./pages/customer/SupportRequests";
import { linkGuestRequests, type SupportId } from "./services/supportApi";
import { openCount } from "./utils/supportList";
import { guidePath } from "./utils/guideRoutes";
import { parseSupportPath, type SupportRoute, supportPath } from "./utils/supportRoutes";
import { invoiceHistoryEntry, invoiceIdForCustomer, readInvoiceHistory, type InvoiceReference } from "./app/invoiceHistory";

/** The product of a /products/<id> address; the product page loads the rest by id. */
const productAt = (pathname: string): Product | null => {
  const id = productIdOf(pathname);
  return id === null ? null : productStub({ id, name: "", price: 0, image: "" });
};

const EMPTY_CART: CartView = { items: [], total: 0 };

type CartOwner = { userId: string | null; cart: CartView };

export default function App() {
  const { user, loading, signOut } = useAuth();
  const role: Role = user?.role ?? "Customer";
  const [invoiceReference, setInvoiceReference] = useState(
    () => readInvoiceHistory(window.location.pathname, window.history.state),
  );
  const [view, setView] = useState<View>(() => invoiceReference ? "invoice" : pageOf(window.location).view);
  const viewRef = useRef<View>(view);
  viewRef.current = view;
  const flightIdRef = useRef(0);
  const [logoFlight, setLogoFlight] = useState<LogoFlight | null>(null);
  const clearLogoFlight = useCallback(
    (id: number) => setLogoFlight((current) => (current?.id === id ? null : current)),
    [],
  );
  const switchView = useCallback((next: View) => {
    const current = viewRef.current;
    if (current === next) {
      setView(next);
      return;
    }
    const enteringAuth = current !== "login" && next === "login";
    const leavingAuth = current === "login" && next !== "login";
    if ((enteringAuth || leavingAuth) && !prefersReducedMotion()) {
      const from = readBrandLogoRect(enteringAuth ? "header" : "auth");
      if (from) {
        flightIdRef.current += 1;
        setLogoFlight({
          id: flightIdRef.current,
          from,
          target: enteringAuth ? "auth" : "header",
          backdrop: enteringAuth ? "#02070A" : "#070D12",
        });
      } else {
        setLogoFlight(null);
      }
    } else {
      setLogoFlight(null);
    }
    viewRef.current = next;
    setView(next);
  }, []);
  /** SCRUM-116. The request on the support page, and the token of the emailed link to it. */
  const [supportRoute, setSupportRoute] = useState<SupportRoute>(
    () => pageOf(window.location).support ?? { requestId: null, linkToken: null },
  );
  const [supportNotice, setSupportNotice] = useState<string | null>(null);
  /** SCRUM-134. The slug of the guide on the guide page. */
  const [guideSlug, setGuideSlug] = useState<string | null>(() => pageOf(window.location).guide);
  /** Staff accounts have no support requests of their own. */
  const support = useSupportList(user?.id ?? null, !loading && role === "Customer");
  const [returnTo, setReturnTo] = useState<View>("home");
  const [authOrigin, setAuthOrigin] = useState<View>("home");
  /** The product on the product page; set by openProduct. */
  const [selected, setSelected] = useState<Product | null>(() => productAt(window.location.pathname));
  const cartOwner = useMemo<CartOwner>(() => ({ userId: user?.id ?? null, cart: EMPTY_CART }), [loading, user?.id]);
  const activeCartOwner = useRef<CartOwner | null>(cartOwner);
  useLayoutEffect(() => {
    activeCartOwner.current = cartOwner;
    return () => { activeCartOwner.current = null; };
  }, [cartOwner]);
  const [cartQueue] = useState(createCartQueue);
  const [cartSnapshot, setCartSnapshot] = useState<{ owner: CartOwner; cart: CartView } | null>(null);
  const cart = cartSnapshot?.owner === cartOwner ? cartSnapshot.cart : EMPTY_CART;
  const [cartMutationCount, setCartMutationCount] = useState(0);
  const applyCart = (updated: CartView) => {
    // Keep the queued guest writes coherent while they drain ahead of the login merge.
    cartOwner.cart = updated;
    if (activeCartOwner.current === cartOwner) setCartSnapshot({ owner: cartOwner, cart: updated });
  };
  const purchasedStock = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    purchasedStock.current.clear();
  }, [user?.id]);
  const onFreshProduct = useCallback(
    (product: Product) => consumePurchasedStock(purchasedStock.current, product),
    [],
  );
  const [cartLoad, setCartLoad] = useState<{ owner: CartOwner; status: "ready" | "failed" } | null>(null);
  const [cartRetry, setCartRetry] = useState(0);
  const [reviewTarget, setReviewTarget] = useState<{ customerId: string; line: OrderHistoryLine } | null>(null);
  const [catalogueVersion, setCatalogueVersion] = useState(0);
  const customerId = !loading && user?.role === "Customer" ? user.id : null;
  const wishlist = useWishlist(customerId);
  const notices = useDiscountNotices(customerId);
  const reloadWishlist = wishlist.reload;
  const reloadNotices = notices.reload;
  useEffect(() => {
    if (view === "wishlist") void reloadWishlist();
    if (view === "discount-notifications") void reloadNotices();
  }, [view, reloadWishlist, reloadNotices]);
  // Separate Shop entries can be adjacent in history. Each owns its own filter controls.
  const [shopEntry, setShopEntry] = useState(0);
  const [shopSort, setShopSort] = useState<ProductSort>("popularity");
  const [shopCategory, setShopCategory] = useState("");
  const [shopSearch, setShopSearch] = useState("");
  const [toast, setToast] = useState<ToastContent | null>(null);
  const reducedMotion = useMediaQuery(REDUCED_MOTION);
  useLayoutEffect(() => {
    if (reducedMotion) {
      setToast((current) => current && "review" in current && current.animate
        ? { ...current, animate: false }
        : current);
    }
  }, [reducedMotion]);
  const toastTimer = useRef(0);
  const [mobileOpen, setMobileOpen] = useState(false);
  /** A home page section waiting to be scrolled to once the home page has its products. */
  const [homeSection, setHomeSection] = useState<HomeSection | null>(null);
  const { activeSection, selectSection, startSettle } = useHomeSectionSpy(view === "home", homeSection);

  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      const invoice = readInvoiceHistory(window.location.pathname, event.state);
      setInvoiceReference(invoice);
      setReviewTarget(null);
      const page = pageOf(window.location);
      if (page.support) setSupportRoute(page.support);
      if (page.guide) setGuideSlug(page.guide);
      setSupportNotice(null);
      // Catalogue pages and invoices share the home address and use their own history state.
      const entry = ["/", "/shop"].includes(window.location.pathname) ? event.state : null;
      const product = productAt(window.location.pathname);
      if (invoice) {
        switchView("invoice");
      } else if (entry?.shop) {
        setShopEntry((key) => key + 1);
        setShopCategory(entry.shop.category);
        setShopSearch(entry.shop.search);
        setShopSort(entry.shop.sort);
        switchView("shop");
      } else if (product) {
        setSelected(product);
        switchView("product");
      } else {
        switchView(page.view);
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [switchView]);

  // Send staff to their dashboard after a reload of a page that is not theirs, or when browser
  // history opens a customer invoice or another role's page.
  const restoredSession = useRef(false);
  useEffect(() => {
    if (loading) return;
    const firstCheck = !restoredSession.current;
    restoredSession.current = true;
    if (!user || user.role === "Customer") return;
    // An emailed support link opens its page for anyone.
    if (view === "login" || view === "support-request") return;
    if (roleNav[user.role].some(([, own]) => own === view)) return;
    if (!firstCheck && view !== "invoice" && !staffViews.has(view)) return;
    const dashboard = roleDefaults[user.role];
    switchView(dashboard);
    // The address of a page they cannot use must not stay above their dashboard.
    if (window.location.pathname !== "/") window.history.replaceState({}, "", ownPath(dashboard) ?? "/");
  }, [loading, user, view, switchView]);

  // A customer who opens a staff address goes to the home page.
  useEffect(() => {
    if (loading || user?.role !== "Customer" || !staffViews.has(view)) return;
    switchView("home");
    window.history.replaceState({}, "", "/");
  }, [loading, user, view, switchView]);

  useEffect(() => {
    if (loading || view !== "login") return;
    const destination = replaceSignedInLogin(user?.role, returnTo, supportRoute.requestId);
    if (destination === "product" && selected) {
      window.history.replaceState({}, "", productPath(selected.id));
    }
    if (destination !== null) switchView(destination);
  }, [loading, user, view, returnTo, supportRoute.requestId, selected, switchView]);

  // If the session ends while a page that needs it is open (expired or revoked), leave that page.
  // A guest who opens the address of such a page signs in first and comes back.
  // It reads the page from viewRef, so running twice in a row (React StrictMode) sees the login
  // page it has just opened and does nothing more.
  const guestAddressChecked = useRef(false);
  useEffect(() => {
    if (loading) return;
    const firstCheck = !guestAddressChecked.current;
    guestAddressChecked.current = true;
    if (user) return;
    const current = viewRef.current;
    const needsLogin = staffViews.has(current) || ["orders", "returns", "profile"].includes(current);
    // Checkout has its own "Sign in to continue" when the session ends while it is open.
    if (firstCheck && (needsLogin || current === "checkout")) {
      setAuthOrigin("home");
      setReturnTo(current);
      switchView("login");
      window.history.replaceState({}, "", "/auth");
      return;
    }
    if (needsLogin || current === "review") {
      switchView("home");
      if (window.location.pathname !== "/") window.history.replaceState({}, "", "/");
    }
  }, [loading, user, view, switchView]);

  useEffect(() => {
    setReviewTarget((target) => target?.customerId === user?.id ? target : null);
  }, [user?.id]);

  // SCRUM-118. A new page starts at the top at once. Scrolling up slowly while the new page draws
  // showed the bottom of a short page for a moment, and the footer jumped about.
  const navigate = (next: View, invoice: InvoiceReference | null = null, _smooth = true) => {
    // SCRUM-118. "Added to your cart" belongs to the page it was said on: on a phone it would sit
    // over the Log in button of the next page. "View cart" itself comes through here too.
    setToast((current) => (current && "added" in current ? null : current));
    const invoiceEntry = next === "invoice" ? invoiceHistoryEntry(invoice, customerId) : null;
    setInvoiceReference(invoiceEntry?.invoice ?? null);
    setHomeSection(null);
    selectSection(null);
    if (next !== "review") setReviewTarget(null);
    // SCRUM-22/27/43. Guests log in before opening checkout, order history or their profile.
    if ((next === "checkout" || next === "orders" || next === "returns" || next === "profile") && !user) {
      setAuthOrigin((current) => (view === "login" ? current : view));
      setReturnTo(next);
      switchView("login");
      if (window.location.pathname !== "/auth") window.history.pushState({}, "", "/auth");
      setMobileOpen(false);
      window.scrollTo({ top: 0, behavior: "instant" });
      return;
    }
    if (staffViews.has(next) && (!user || user.role === "Customer")) {
      setAuthOrigin((current) => (view === "login" ? current : view));
      setReturnTo(next);
      switchView("login");
      if (window.location.pathname !== "/auth") window.history.pushState({}, "", "/auth");
      setMobileOpen(false);
      window.scrollTo({ top: 0, behavior: "instant" });
      return;
    }
    if (next === "login") {
      const origin = view === "login" ? "home" : view;
      setAuthOrigin(origin);
      setReturnTo(origin);
    }
    if (next === "shop") {
      setShopEntry((key) => key + 1);
      setShopSort("popularity");
      setShopCategory("");
      setShopSearch("");
    }
    switchView(next);
    // The list has its own address, so it can be reloaded.
    if (next === "support-requests") setSupportRoute({ requestId: null, linkToken: null });
    // After paying, the invoice takes the place of the checkout: Back opens the cart, not a payment form.
    window.history[view === "checkout" && next === "invoice" ? "replaceState" : "pushState"](
      invoiceEntry ?? {},
      "",
      next === "login"
        ? "/auth"
        : next === "support-requests"
          ? supportPath()
          : next === "support-request"
            ? supportPath(supportRoute.requestId)
            : ownPath(next) ??
              (next === "guide" && guideSlug
                ? guidePath(guideSlug)
                : next === "product" && selected
                  ? productPath(selected.id)
                  : "/"),
    );
    setMobileOpen(false);
    window.scrollTo({ top: 0, behavior: "instant" });
  };

  /** Scrolls to a section of the home page, opening the home page first when needed. */
  const goToSection = (section: HomeSection) => {
    if (view === "home") {
      selectSection(section);
      scrollToSection(section);
      return;
    }
    navigate("home", null, false);
    selectSection(section, true);
    setHomeSection(section);
  };

  /** SCRUM-116. One request on its own page. */
  const openSupportRequest = (id: SupportId, notice: string | null = null) => {
    setSupportRoute({ requestId: id, linkToken: null });
    setSupportNotice(notice);
    setHomeSection(null);
    selectSection(null);
    switchView("support-request");
    window.history.pushState({}, "", supportPath(id));
    setMobileOpen(false);
    window.scrollTo({ top: 0, behavior: "instant" });
  };

  /** The emailed link was used (or cannot work): its token leaves the address bar. */
  const supportLinkUsed = useCallback(() => {
    setSupportRoute((current) => ({ ...current, linkToken: null }));
    const route = parseSupportPath(window.location.pathname);
    if (route) window.history.replaceState({}, "", supportPath(route.requestId));
  }, []);

  const finishAuthentication = (account: SessionUser) => {
    const next = loginDestination(account.role, returnTo);
    switchView(next);
    window.history.replaceState(
      {},
      "",
      next === "support-requests"
        ? supportPath()
        : next === "support-request"
          ? supportPath(supportRoute.requestId)
          : ownPath(next) ??
            (next === "guide" && guideSlug
              ? guidePath(guideSlug)
              : next === "product" && selected
                ? productPath(selected.id)
                : "/"),
    );
    window.scrollTo({ top: 0, behavior: "instant" });
    notify(`Welcome, ${account.name}`);
  };

  const logout = async () => {
    setMobileOpen(false);
    await signOut();
    setInvoiceReference(null);
    setReviewTarget(null);
    switchView("home");
    window.history.pushState({}, "", "/");
    notify("You have been logged out");
  };

  const showToast = (content: ToastContent, duration = 2500) => {
    window.clearTimeout(toastTimer.current);
    setToast(content);
    toastTimer.current = window.setTimeout(() => setToast(null), duration);
  };

  // Long messages (a reason from the server) stay longer: about 60 ms per character, at least 2.5 s.
  const notify: Notify = (message, tone) => showToast({ message, tone }, Math.max(2500, message.length * 60));

  // Load the cart on page load and after login, after any pending guest writes.
  useEffect(() => {
    if (loading || role !== "Customer") return;
    let cancelled = false;
    setCartLoad(null);
    if (cartOwner.userId) void linkGuestRequests().catch(() => undefined);
    void cartQueue.enqueue(async () => {
      if (cancelled || activeCartOwner.current !== cartOwner) return;
      try {
        const updated = cartOwner.userId
          ? await mergeGuestCart(cartOwner.userId)
          : await fetchCart(null);
        if (cancelled || activeCartOwner.current !== cartOwner) return;
        applyCart(updated);
        setCartLoad({ owner: cartOwner, status: "ready" });
      } catch (error) {
        if (cancelled || activeCartOwner.current !== cartOwner) return;
        setCartLoad({ owner: cartOwner, status: "failed" });
        notify(cartErrorMessage(error), "warning");
      }
    });
    return () => { cancelled = true; };
  }, [loading, role, cartOwner, cartQueue, cartRetry]);

  const mutateCart = (run: () => Promise<CartView | null>, onUpdated?: (cart: CartView) => void) => {
    setCartMutationCount((count) => count + 1);
    return cartQueue.enqueue(async () => {
      try {
        // Old guest writes still belong to this browser's guest cart. A stale signed-in write
        // must never be sent with a different account's access token.
        if (cartOwner.userId && activeCartOwner.current !== cartOwner) return;
        const updated = await run();
        if (updated === null) return;
        if (activeCartOwner.current === cartOwner) onUpdated?.(updated);
        applyCart(updated);
      } catch (error) {
        if (activeCartOwner.current !== cartOwner) return;
        if (error instanceof ApiError && [400, 404, 409].includes(error.status)) {
          setCatalogueVersion((version) => version + 1);
          const refreshed = await fetchCart(cartOwner.userId).catch(() => null);
          if (refreshed) applyCart(refreshed);
        }
        if (activeCartOwner.current === cartOwner) notify(cartErrorMessage(error), "warning");
      } finally {
        setCartMutationCount((count) => count - 1);
      }
    });
  };

  const addToCart = (product: Product, variantId?: string) => mutateCart(
    () => addCartItem(product.id, cartOwner.userId, variantId),
    () => showToast({ added: product }),
  );

  const changeCartQuantity = (lineKey: string, delta: -1 | 1, onUpdated: (cart: CartView) => void) =>
    mutateCart(async () => {
      const line = cartOwner.cart.items.find((item) => cartLineKey(item) === lineKey);
      if (!line) return null;
      const quantity = nextCartQuantity(line, delta);
      return quantity === null ? null : setCartQuantity(line.productId, quantity, cartOwner.userId, line.variantId);
    }, onUpdated);

  const removeFromCart = (productId: string, variantId?: string) =>
    mutateCart(() => removeCartItem(productId, cartOwner.userId, variantId));

  /** Opens the shop on one category (slug from GET /api/categories). */
  const openCategory = (slug: string) => {
    navigate("shop");
    setShopCategory(slug);
  };

  /** Opens the shop searched for one brand; the API has no brand filter. */
  const openBrand = (brand: string) => {
    navigate("shop");
    setShopSearch(brand);
  };

  const sectionShown = useCallback(() => {
    setHomeSection(null);
    startSettle();
  }, [startSettle]);

  const openProduct = (product: Product) => {
    setSelected(product);
    navigate("product");
    window.history.replaceState({}, "", productPath(product.id));
  };

  /** SCRUM-134. Opens one guide on its own address, at the top of the page. */
  const openGuide = (slug: string) => {
    if (!guideBySlug(slug)) return;
    setToast((current) => (current && "added" in current ? null : current));
    setInvoiceReference(null);
    setReviewTarget(null);
    setHomeSection(null);
    selectSection(null);
    setGuideSlug(slug);
    switchView("guide");
    window.history.pushState({}, "", guidePath(slug));
    setMobileOpen(false);
    window.scrollTo({ top: 0, behavior: "instant" });
  };

  if (loading || (view === "login" && user))
    return (
      <div className="app app--shop app--booting" aria-busy="true">
        <span className="spinner" role="status" aria-label="Loading" />
      </div>
    );

  const screen = (() => {
    if (view === "home")
      return (
        <Home
          openShop={() => navigate("shop")}
          openCategory={openCategory}
          openBrand={openBrand}
          openGuide={openGuide}
          openProduct={openProduct}
          addToCart={addToCart}
          section={homeSection}
          onSectionShown={sectionShown}
          refreshKey={catalogueVersion}
        />
      );
    if (view === "guide") {
      const guide = guideSlug ? guideBySlug(guideSlug) : undefined;
      if (guide)
        return (
          <GuidePage
            key={guide.slug}
            guide={guide}
            openGuide={openGuide}
            openCategory={openCategory}
            openProduct={openProduct}
            addToCart={addToCart}
            backToGuides={() => goToSection("guides")}
          />
        );
      // Only known guides reach this view (pageOf and openGuide check the slug).
      return null;
    }
    if (view === "shop")
      return (
        <Shop
          key={shopEntry}
          initialSort={shopSort}
          openProduct={(item, shop) => {
            // Back should reopen the same search, not the home page. Re-fetch live prices and stock.
            window.history.replaceState({ shop }, "");
            openProduct(item);
          }}
          addToCart={addToCart}
          initialCategory={shopCategory}
          initialSearch={shopSearch}
          refreshKey={catalogueVersion}
        />
      );
    if (view === "product" && selected)
      return (
        <ProductDetail
          key={`${user?.id ?? "guest"}:${selected.id}`}
          product={selected}
          addToCart={addToCart}
          inWishlist={isInWishlist(wishlist.items, selected.id)}
          wishlistBusy={wishlist.loading || wishlist.saving}
          onWishlist={(product) => void wishlist.toggle(product, notify)}
          navigate={navigate}
          openCategory={openCategory}
          openBrand={openBrand}
          refreshKey={catalogueVersion}
          onFreshProduct={onFreshProduct}
        />
      );
    if (view === "cart")
      return (
        <Cart
          key={user?.id ?? "guest"}
          cart={cart}
          changeQuantity={changeCartQuantity}
          mutating={cartMutationCount > 0}
          removeItem={removeFromCart}
          navigate={navigate}
          openProduct={openProduct}
        />
      );
    if (view === "login")
      return (
        <AuthPage
          onAuthenticated={finishAuthentication}
          onCancel={() => navigate(authOrigin === "login" || authOrigin === "invoice" ? "home" : authOrigin)}
          logoHidden={logoFlight?.target === "auth"}
        />
      );
    if (view === "checkout") {
      const status = cartLoad?.owner === cartOwner ? cartLoad.status : undefined;
      if (user?.role === "Customer" && !loading && status === "ready") {
        return (
          <Checkout
            key={user.id}
            cart={cart}
            customer={user}
            onOrderPlaced={(lines) => rememberPurchasedStock(purchasedStock.current, lines)}
            onSuccess={(id) => {
              applyCart(EMPTY_CART);
              setCatalogueVersion((version) => version + 1);
              navigate("invoice", { id, customerId: user.id });
            }}
            refreshCart={() => cartQueue.enqueue(async () => {
              if (activeCartOwner.current !== cartOwner) return false;
              const refreshed = await fetchCart(user.id).catch(() => null);
              if (activeCartOwner.current !== cartOwner) return false;
              setCatalogueVersion((version) => version + 1);
              if (!refreshed) return false;
              applyCart(refreshed);
              return true;
            })}
            openOrders={() => navigate("orders")}
            backToCart={() => navigate("cart")}
          />
        );
      }
      return (
        <div className="page narrow">
          <h1>Checkout</h1>
          {!loading && !user ? (
            <Button onClick={() => navigate("checkout")}>Sign in to continue</Button>
          ) : !loading && user?.role !== "Customer" ? (
            <p>Checkout is available to customer accounts.</p>
          ) : status === "failed" ? (
            <>
              <p role="alert">Could not load your cart.</p>
              <Button onClick={() => setCartRetry((attempt) => attempt + 1)}>Try again</Button>
            </>
          ) : (
            <>
              <span className="sr-only" role="status">
                Loading your cart
              </span>
              <Skeleton style={{ height: 320, borderRadius: 26 }} />
            </>
          )}
        </div>
      );
    }
    if (view === "invoice") {
      if (role !== "Customer") return null;
      const invoiceId = invoiceIdForCustomer(invoiceReference, customerId);
      return (
        <Invoice
          key={`${customerId ?? "guest"}:${invoiceId ?? "missing"}`}
          customerId={customerId}
          invoiceId={invoiceId}
          notify={notify}
          navigate={navigate}
        />
      );
    }
    // Keyed by the account, so signing in as someone else always loads their own orders.
    if (view === "orders")
      return user?.role === "Customer" ? (
        <Orders
          key={user.id}
          customerId={user.id}
          notify={notify}
          onOpenInvoice={(invoiceId) => navigate("invoice", { id: invoiceId, customerId: user.id })}
          onShop={() => navigate("shop")}
          onReturns={() => navigate("returns")}
          openProduct={openProduct}
          onReview={(line) => {
            setReviewTarget({ customerId: user.id, line });
            navigate("review");
          }}
        />
      ) : (
        <div className="page narrow">
          <h1>My orders</h1>
          <p>Order history is available to customer accounts.</p>
        </div>
      );
    // SCRUM-45. Every return of the customer, keyed by the account like My orders.
    if (view === "returns")
      return user?.role === "Customer" ? (
        <Returns key={user.id} customerId={user.id} onOrders={() => navigate("orders")} />
      ) : (
        <div className="page narrow">
          <h1>My returns</h1>
          <p>Returns are available to customer accounts.</p>
        </div>
      );
    if (view === "wishlist")
      return (
        <Wishlist
          products={wishlist.items}
          openProduct={openProduct}
          addToCart={addToCart}
          onShop={() => navigate("shop")}
          signedIn={Boolean(customerId)}
          onSignIn={() => navigate("login")}
          loading={wishlist.loading}
          error={wishlist.error}
          reload={reloadWishlist}
        />
      );
    if (view === "discount-notifications")
      return customerId ? (
        <DiscountNotices
          key={customerId}
          {...notices}
          openProduct={(id) => openProduct(productStub({ id, name: "", price: 0, image: "" }))}
          openWishlist={() => navigate("wishlist")}
        />
      ) : (
        <div className="page narrow">
          <h1>Discount notifications</h1>
          <Button onClick={() => navigate("login")}>Sign in to view your notifications</Button>
        </div>
      );
    if (view === "profile")
      return user ? (
        <Profile
          key={user.id}
          user={user}
          navigate={navigate}
          support={support}
          openSupportRequest={openSupportRequest}
        />
      ) : null;
    if (view === "support-requests")
      return (
        <SupportRequests
          key={user?.id ?? "guest"}
          support={support}
          signedIn={Boolean(user)}
          open={openSupportRequest}
          signIn={() => navigate("login")}
          shop={() => navigate("shop")}
        />
      );
    if (view === "support-request" && supportRoute.requestId !== null)
      return (
        <SupportRequestPage
          // Another request or account starts a fresh page with its own stream.
          key={`${user?.id ?? "guest"} ${supportRoute.requestId}`}
          id={supportRoute.requestId}
          linkToken={supportRoute.linkToken}
          linkUsed={supportLinkUsed}
          notice={supportNotice}
          openRequest={openSupportRequest}
          openList={() => navigate("support-requests")}
          signedIn={Boolean(user)}
          signIn={() => navigate("login")}
        />
      );
    if (view === "review" && user?.role === "Customer" && reviewTarget?.customerId === user.id)
      return (
        <ReviewForm
          key={`${user.id}:${reviewTarget.line.id}`}
          line={reviewTarget.line}
          onSaved={(review) => showToast({ review, animate: !prefersReducedMotion() }, 4000)}
          backToOrders={() => navigate("orders")}
        />
      );
    if (view === "review")
      return (
        <div className="page narrow">
          <h1>Product review</h1>
          {user?.role === "Customer" ? (
            <>
              <p>Choose a delivered item from your orders to write a review.</p>
              <Button onClick={() => navigate("orders")}>My orders</Button>
            </>
          ) : (
            <p>Product reviews are available to customer accounts.</p>
          )}
        </div>
      );
    if (view === "pm-products")
      return user?.role === "Product Manager" ? (
        <ProductManagement key={user.id} userId={user.id} notify={notify} />
      ) : (
        <p className="page">Products are available to product managers.</p>
      );
    if (view === "pm-deliveries")
      return user?.role === "Product Manager" ? (
        <Deliveries key={user.id} userId={user.id} notify={notify} />
      ) : (
        <p className="page">Deliveries are available to product managers.</p>
      );
    if (view === "pm-invoices")
      return user?.role === "Product Manager" ? (
        <Invoices key={user.id} userId={user.id} notify={notify} manager="product" />
      ) : (
        <p className="page">These invoices are available to product managers.</p>
      );
    if (view === "pm-reviews")
      return user?.role === "Product Manager" ? (
        <ReviewQueue key={user.id} notify={notify} />
      ) : (
        <p className="page">The review queue is available to product managers.</p>
      );
    if (view === "sales-pricing")
      return user?.role === "Sales Manager" ? (
        <Pricing key={user.id} userId={user.id} notify={notify} />
      ) : (
        <p className="page">Prices and discounts are available to sales managers.</p>
      );
    if (view === "sales-invoices")
      return user?.role === "Sales Manager" ? (
        <Invoices key={user.id} userId={user.id} notify={notify} />
      ) : (
        <p className="page">These invoices are available to sales managers.</p>
      );
    if (view === "sales-analytics") return <Analytics />;
    if (view === "sales-refunds")
      return user?.role === "Sales Manager" ? (
        <Refunds key={user.id} userId={user.id} notify={notify} />
      ) : (
        <p className="page">Refund requests are available to sales managers.</p>
      );
    return <SupportDesk notify={notify} />;
  })();

  return (
    <div className={`app ${staffViews.has(view) ? "app--staff" : "app--shop"}`}>
      <Header
        role={role}
        user={user}
        logout={logout}
        nav={roleNav[role]}
        view={view}
        activeSection={activeSection}
        navigate={navigate}
        goToSection={goToSection}
        cartCount={cart.items.reduce((sum, line) => sum + line.quantity, 0)}
        supportCount={openCount(support.conversations)}
        unreadNotices={notices.unread}
        onAccountMenu={support.reload}
        mobileOpen={mobileOpen}
        setMobileOpen={setMobileOpen}
        logoHidden={logoFlight?.target === "header"}
      />
      {/* Every shop page except the home page sits on two soft glows. */}
      <main className={view !== "home" && !staffViews.has(view) ? "glow-page" : undefined}>
        {/* SCRUM-118. A page that fails to draw shows a message with "Try again"; the header, the
            footer and the chat stay. Opening another page starts it over. */}
        <ErrorBoundary resetKey={`${view}:${supportRoute.requestId ?? ""}:${view === "guide" ? guideSlug : ""}:${user?.id ?? ""}`}>
          {screen}
        </ErrorBoundary>
      </main>
      {role === "Customer" && (
        <Footer navigate={navigate} openCategory={openCategory} goToSection={goToSection} signedIn={Boolean(user)} />
      )}
      {/* Rally is for shoppers: staff pages and staff accounts have no chat bubble. */}
      {role === "Customer" && !staffViews.has(view) && (
        <ErrorBoundary what="chat">
          <RallyAssistant
            userId={user?.id ?? null}
            name={user ? firstName(user.name) : undefined}
            openProduct={openProduct}
            openSupportRequests={() => navigate("support-requests")}
          />
        </ErrorBoundary>
      )}
      {toast && <Toast toast={toast} onViewCart={() => navigate("cart")} />}
      {logoFlight && <BrandLogoFlight flight={logoFlight} onDone={clearLogoFlight} />}
    </div>
  );
}
