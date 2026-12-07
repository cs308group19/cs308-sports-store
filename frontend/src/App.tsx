import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { OrderHistoryLine } from "./types/orderHistory";
import type { Role, Product, CartView } from "./types/models";
import { ApiError } from "./lib/api";
import { addCartItem, cartErrorMessage, fetchCart, mergeGuestCart, removeCartItem, setCartQuantity } from "./services/cartApi";
import { type View, roleDefaults, roleNav, staffViews } from "./app/navigation";
import { RallyAssistant } from "./components/assistant/RallyAssistant";
import { firstName } from "./components/assistant/rallyChat";
import { useAuth } from "./auth/AuthProvider";
import type { SessionUser } from "./auth/types";
import { Footer } from "./components/layout/Footer";
import { Header, type HomeSection } from "./components/layout/Header";
import { Button } from "./components/ui/Button";
import { ErrorBoundary } from "./components/ui/ErrorBoundary";
import { Skeleton } from "./components/ui/Skeleton";
import { Toast, type ToastContent } from "./components/ui/Toast";
import { AuthPage } from "./pages/auth/AuthPage";
import { Cart } from "./pages/customer/Cart";
import { Checkout } from "./pages/customer/Checkout";
import { Home } from "./pages/customer/Home";
import { Invoice } from "./pages/customer/Invoice";
import { Orders } from "./pages/customer/Orders";
import { ProductDetail } from "./pages/customer/ProductDetail";
import { Profile } from "./pages/customer/Profile";
import { ReviewForm } from "./pages/customer/ReviewForm";
import { Shop } from "./pages/customer/Shop";
import { Wishlist } from "./pages/customer/Wishlist";
import { useHomeSectionSpy } from "./hooks/useHomeSectionSpy";
import { prefersReducedMotion, REDUCED_MOTION, useMediaQuery } from "./hooks/useMediaQuery";
import { consumePurchasedStock, rememberPurchasedStock } from "./utils/purchaseFeedback";
import { scrollToSection } from "./utils/scrollToSection";
import { isInWishlist, toggleWishlistItem } from "./utils/wishlist";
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
import { parseSupportPath, type SupportRoute, supportPath } from "./utils/supportRoutes";

interface CheckoutInvoice {
  id: string;
  customerId: string;
}

/** The page an address opens: the login page, a support page (SCRUM-116) or home. */
function pageOf(location: Location): { view: View; support: SupportRoute | null } {
  const support = parseSupportPath(location.pathname, location.search);
  if (support) {
    return { view: support.requestId === null ? "support-requests" : "support-request", support };
  }
  return { view: location.pathname === "/auth" ? "login" : "home", support: null };
}

export default function App() {
  const { user, loading, signOut } = useAuth();
  const role: Role = user?.role ?? "Customer";
  const [view, setView] = useState<View>(() => pageOf(window.location).view);
  /** SCRUM-116. The request on the support page, and the token of the emailed link to it. */
  const [supportRoute, setSupportRoute] = useState<SupportRoute>(
    () => pageOf(window.location).support ?? { requestId: null, linkToken: null },
  );
  const [supportNotice, setSupportNotice] = useState<string | null>(null);
  /** Staff accounts have no support requests of their own. */
  const support = useSupportList(user?.id ?? null, !loading && role === "Customer");
  const [returnTo, setReturnTo] = useState<View>("home");
  const [authOrigin, setAuthOrigin] = useState<View>("home");
  /** The product on the product page; set by openProduct. */
  const [selected, setSelected] = useState<Product | null>(null);
  const [cart, setCart] = useState<CartView>({ items: [], total: 0 });
  const purchasedStock = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    purchasedStock.current.clear();
  }, [user?.id]);
  const onFreshProduct = useCallback(
    (product: Product) => consumePurchasedStock(purchasedStock.current, product),
    [],
  );
  const [cartLoad, setCartLoad] = useState<{ userId: string; status: "ready" | "failed" } | null>(null);
  const [cartRetry, setCartRetry] = useState(0);
  const [reviewTarget, setReviewTarget] = useState<{ customerId: string; line: OrderHistoryLine } | null>(null);
  const [checkoutInvoice, setCheckoutInvoice] = useState<CheckoutInvoice | null>(null);
  const [catalogueVersion, setCatalogueVersion] = useState(0);
  const [wishlist, setWishlist] = useState<Product[]>([]);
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
    const onPopState = () => {
      setCheckoutInvoice(null);
      setReviewTarget(null);
      const page = pageOf(window.location);
      if (page.support) setSupportRoute(page.support);
      setSupportNotice(null);
      setView(page.view);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  // After a page reload, send a signed-in staff member straight to their dashboard.
  const restoredSession = useRef(false);
  useEffect(() => {
    if (loading || restoredSession.current) return;
    restoredSession.current = true;
    // An emailed support link opens its page for anyone.
    if (user && user.role !== "Customer" && view !== "support-request") {
      setView(roleDefaults[user.role]);
    }
  }, [loading, user]);

  // If the session ends while a staff page, orders or the profile is open (expired or revoked),
  // leave that page.
  useEffect(() => {
    if (!loading && !user && (staffViews.has(view) || view === "orders" || view === "profile" || view === "review"))
      setView("home");
  }, [loading, user, view]);

  useEffect(() => {
    setCheckoutInvoice((invoice) => invoice?.customerId === user?.id ? invoice : null);
    setReviewTarget((target) => target?.customerId === user?.id ? target : null);
  }, [user?.id]);

  // SCRUM-118. A new page starts at the top at once. Scrolling up slowly while the new page draws
  // showed the bottom of a short page for a moment, and the footer jumped about.
  const navigate = (next: View, invoice: CheckoutInvoice | null = null, _smooth = true) => {
    // SCRUM-118. "Added to your cart" belongs to the page it was said on: on a phone it would sit
    // over the Log in button of the next page. "View cart" itself comes through here too.
    setToast((current) => (current && "added" in current ? null : current));
    setCheckoutInvoice(invoice);
    setHomeSection(null);
    selectSection(null);
    if (next !== "review") setReviewTarget(null);
    // SCRUM-22/27/43. Guests log in before opening checkout, order history or their profile.
    if ((next === "checkout" || next === "orders" || next === "profile") && !user) {
      setAuthOrigin((current) => (view === "login" ? current : view));
      setReturnTo(next);
      setView("login");
      if (window.location.pathname !== "/auth") window.history.pushState({}, "", "/auth");
      setMobileOpen(false);
      window.scrollTo({ top: 0, behavior: "instant" });
      return;
    }
    if (staffViews.has(next) && (!user || user.role === "Customer")) {
      setAuthOrigin((current) => (view === "login" ? current : view));
      setReturnTo(next);
      setView("login");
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
      setShopCategory("");
      setShopSearch("");
    }
    setView(next);
    // The list has its own address, so it can be reloaded.
    if (next === "support-requests") setSupportRoute({ requestId: null, linkToken: null });
    window.history.pushState(
      {},
      "",
      next === "login"
        ? "/auth"
        : next === "support-requests"
          ? supportPath()
          : next === "support-request"
            ? supportPath(supportRoute.requestId)
            : "/",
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
    setView("support-request");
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
    const destination = account.role === "Customer" ? returnTo : roleDefaults[account.role];
    const next = staffViews.has(destination) && account.role === "Customer" ? "home" : destination;
    setView(next);
    window.history.replaceState(
      {},
      "",
      next === "support-requests"
        ? supportPath()
        : next === "support-request"
          ? supportPath(supportRoute.requestId)
          : "/",
    );
    window.scrollTo({ top: 0, behavior: "instant" });
    notify(`Welcome, ${account.name}`);
  };

  const logout = async () => {
    setMobileOpen(false);
    await signOut();
    setReviewTarget(null);
    setView("home");
    window.history.pushState({}, "", "/");
    notify("You have been logged out");
  };

  const showToast = (content: ToastContent, duration = 2500) => {
    window.clearTimeout(toastTimer.current);
    setToast(content);
    toastTimer.current = window.setTimeout(() => setToast(null), duration);
  };

  const notify = (message: string) => showToast({ message });

  // Load the cart on page load and after login. A guest cart is merged into the customer cart first.
  useEffect(() => {
    if (loading) return;
    let cancelled = false;
    setCartLoad(null);
    void (async () => {
      // SCRUM-116. This browser's guest support requests move to the account the same way the
      // guest cart does. A failure only leaves them for the next sign-in.
      if (user?.role === "Customer") void linkGuestRequests().catch(() => undefined);
      try {
        if (user) await mergeGuestCart();
        const currentCart = await fetchCart(Boolean(user));
        if (cancelled) return;
        setCart(currentCart);
        if (user) setCartLoad({ userId: user.id, status: "ready" });
      } catch (error) {
        if (cancelled) return;
        if (user) setCartLoad({ userId: user.id, status: "failed" });
        notify(cartErrorMessage(error));
      }
    })();
    return () => {
      cancelled = true;
    };
    // The cart depends on who is signed in, not on the rest of the user object.
  }, [loading, user?.id, cartRetry]);

  const addToCart = async (product: Product) => {
    try {
      setCart(await addCartItem(product.id, Boolean(user)));
      showToast({ added: product });
    } catch (error) {
      if (error instanceof ApiError && (error.status === 400 || error.status === 409)) {
        // SCRUM-15. Stock may have changed in another session; refresh visible catalogue data.
        setCatalogueVersion((version) => version + 1);
      }
      notify(cartErrorMessage(error));
    }
  };

  const changeCartQuantity = async (productId: string, quantity: number, onUpdated: (cart: CartView) => void) => {
    try {
      const updated = await setCartQuantity(productId, quantity, Boolean(user));
      onUpdated(updated);
      setCart(updated);
    } catch (error) {
      notify(cartErrorMessage(error));
    }
  };

  const removeFromCart = async (productId: string) => {
    try {
      setCart(await removeCartItem(productId, Boolean(user)));
    } catch (error) {
      notify(cartErrorMessage(error));
    }
  };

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
  };

  const screen = (() => {
    if (view === "home")
      return (
        <Home
          openShop={() => navigate("shop")}
          openCategory={openCategory}
          openBrand={openBrand}
          openProduct={openProduct}
          addToCart={addToCart}
          section={homeSection}
          onSectionShown={sectionShown}
          refreshKey={catalogueVersion}
        />
      );
    if (view === "shop")
      return (
        <Shop
          openProduct={openProduct}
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
          inWishlist={isInWishlist(wishlist, selected.id)}
          onWishlist={(product) => {
            const { items, saved } = toggleWishlistItem(wishlist, product);
            setWishlist(items);
            notify(saved ? "Saved to your wishlist" : "Removed from your wishlist");
          }}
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
          removeItem={removeFromCart}
          navigate={navigate}
          openProduct={openProduct}
        />
      );
    if (view === "login")
      return (
        <AuthPage
          onAuthenticated={finishAuthentication}
          onCancel={() => navigate(authOrigin === "login" ? "home" : authOrigin)}
        />
      );
    if (view === "checkout") {
      const status = cartLoad?.userId === user?.id ? cartLoad?.status : undefined;
      if (user?.role === "Customer" && !loading && status === "ready") {
        return (
          <Checkout
            key={user.id}
            cart={cart}
            customer={user}
            onOrderPlaced={(lines) => rememberPurchasedStock(purchasedStock.current, lines)}
            onSuccess={(id) => {
              setCart({ items: [], total: 0 });
              setCatalogueVersion((version) => version + 1);
              navigate("invoice", { id, customerId: user.id });
            }}
            onCartRefresh={setCart}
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
      const invoiceId = user?.role === "Customer" && checkoutInvoice?.customerId === user.id
        ? checkoutInvoice.id
        : null;
      return <Invoice key={invoiceId ?? "missing"} invoiceId={invoiceId} notify={notify} navigate={navigate} />;
    }
    // Keyed by the account, so signing in as someone else always loads their own orders.
    if (view === "orders")
      return user?.role === "Customer" ? (
        <Orders
          key={user.id}
          onOpenInvoice={(invoiceId) => navigate("invoice", { id: invoiceId, customerId: user.id })}
          onShop={() => navigate("shop")}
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
    if (view === "wishlist")
      return (
        <Wishlist
          products={wishlist}
          openProduct={openProduct}
          addToCart={addToCart}
          onShop={() => navigate("shop")}
        />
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
    if (view === "pm-products") return <ProductManagement notify={notify} />;
    if (view === "pm-deliveries") return <Deliveries notify={notify} />;
    if (view === "pm-invoices") return <Invoices notify={notify} manager="product" />;
    if (view === "pm-reviews")
      return user?.role === "Product Manager" ? (
        <ReviewQueue key={user.id} notify={notify} />
      ) : (
        <p className="page">The review queue is available to product managers.</p>
      );
    if (view === "sales-pricing") return <Pricing notify={notify} />;
    if (view === "sales-invoices") return <Invoices notify={notify} />;
    if (view === "sales-analytics") return <Analytics />;
    if (view === "sales-refunds") return <Refunds notify={notify} />;
    return <SupportDesk notify={notify} />;
  })();

  if (loading)
    return (
      <div className="app app--shop app--booting" aria-busy="true">
        <span className="spinner" role="status" aria-label="Loading" />
      </div>
    );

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
        onAccountMenu={support.reload}
        mobileOpen={mobileOpen}
        setMobileOpen={setMobileOpen}
      />
      {/* Every shop page except the home page sits on two soft glows. */}
      <main className={view !== "home" && !staffViews.has(view) ? "glow-page" : undefined}>
        {/* SCRUM-118. A page that fails to draw shows a message with "Try again"; the header, the
            footer and the chat stay. Opening another page starts it over. */}
        <ErrorBoundary resetKey={`${view}:${supportRoute.requestId ?? ""}:${user?.id ?? ""}`}>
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
    </div>
  );
}
