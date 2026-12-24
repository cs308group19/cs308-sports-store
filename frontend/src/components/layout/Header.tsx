import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Role } from "../../types/models";
import { type View, roleDefaults } from "../../app/navigation";
import type { SessionUser } from "../../auth/types";
import { useRafScroll } from "../../hooks/useRafScroll";
import type { NavHomeSection } from "../../utils/activeHomeSection";
import { badgeText } from "../../utils/supportList";
import { Icon } from "../ui/Icon";
import { Logo } from "../ui/Logo";
import { nextCompact } from "./headerScroll";

/** Sections of the home page the header links to. */
export type HomeSection = "drop" | "brands" | "sports" | "trending" | "guides" | "sale";

const SECTION_LINKS: Array<[string, NavHomeSection]> = [
  ["Brands", "brands"],
  ["Sports", "sports"],
  ["Guides", "guides"],
  ["Sale", "sale"],
];

/** The page is scrolled this far before the bar behind the header appears. When it shrinks is in headerScroll.ts. */
const BAR_AFTER = 24;

export function Header({
  role,
  user,
  logout,
  nav,
  view,
  activeSection = null,
  navigate,
  goToSection,
  cartCount,
  supportCount = 0,
  unreadNotices = 0,
  onAccountMenu,
  mobileOpen,
  setMobileOpen,
  logoHidden = false,
}: {
  role: Role;
  user: SessionUser | null;
  logout: () => void;
  nav: Array<[string, View]>;
  view: View;
  activeSection?: NavHomeSection | null;
  navigate: (v: View) => void;
  goToSection: (section: HomeSection) => void;
  cartCount: number;
  /** SCRUM-116. Support requests that are waiting or in progress, for the badge. */
  supportCount?: number;
  unreadNotices?: number;
  /** Called when a menu with the badge opens, so it can be brought up to date. */
  onAccountMenu?: () => void;
  mobileOpen: boolean;
  setMobileOpen: (v: boolean) => void;
  logoHidden?: boolean;
}) {
  const header = useRef<HTMLElement>(null);
  const account = useRef<HTMLDivElement>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const customer = role === "Customer";
  const variant = !customer ? "staff" : view === "home" ? "home" : "page";
  const checkoutStep = view === "checkout" ? 2 : view === "invoice" ? 3 : 0;
  const hideLogo = view === "login" || logoHidden;

  const syncScrollState = () => {
    const bar = header.current;
    if (!bar) return;
    const y = window.scrollY;
    bar.classList.toggle("header--compact", nextCompact(bar.classList.contains("header--compact"), y));
    bar.classList.toggle("header--scrolled", y > BAR_AFTER);
  };

  useLayoutEffect(syncScrollState, [view]);
  useRafScroll(syncScrollState);

  useEffect(() => setAccountOpen(false), [view, user?.id]);

  useEffect(() => {
    if (accountOpen || mobileOpen) onAccountMenu?.();
  }, [accountOpen, mobileOpen]);

  useEffect(() => {
    if (!accountOpen) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !account.current?.contains(event.target as Node))
        setAccountOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [accountOpen]);

  const go = (target: View) => {
    setAccountOpen(false);
    navigate(target);
  };
  const section = (id: HomeSection) => {
    setMobileOpen(false);
    goToSection(id);
  };

  // SCRUM-43. Guests see the account pages too; App sends them to login and back to the page.
  const accountLinks: Array<[string, View]> = [
    ...(user ? [] : ([["Sign in", "login"]] as Array<[string, View]>)),
    ["My profile", "profile"],
    ["My orders", "orders"],
    ["My returns", "returns"],
    ["Support requests", "support-requests"],
    ["Wishlist", "wishlist"],
  ];

  const badge = badgeText(supportCount);
  const noticeBadge = badgeText(unreadNotices);
  /** A menu entry's text, with the support badge on its own entry. */
  const linkText = (label: string, target: View) => (
    <>
      {label}
      {target === "support-requests" && badge && (
        <span className="menu-badge">
          {badge}
          <span className="sr-only"> open</span>
        </span>
      )}
    </>
  );

  return (
    <header ref={header} className={`header header--${variant}`}>
      <div className="header-bar">
        <button
          className={`header-logo${hideLogo ? " header-logo--hidden" : ""}`}
          aria-label="RALLY home"
          aria-hidden={hideLogo || undefined}
          tabIndex={hideLogo ? -1 : undefined}
          onClick={() => go(roleDefaults[role])}
        >
          <Logo brandSlot="header" />
        </button>

        {checkoutStep > 0 && customer ? (
          <ol className="header-steps" aria-label="Checkout progress">
            {["Cart", "Payment", "Invoice"].map((label, index) => {
              const state = index + 1 < checkoutStep ? "done" : index + 1 === checkoutStep ? "current" : "next";
              return (
                <li key={label} className={state} aria-current={state === "current" ? "step" : undefined}>
                  <span aria-hidden="true">{state === "done" ? "✓" : index + 1}</span>
                  {label}
                </li>
              );
            })}
          </ol>
        ) : (
          <nav className="header-nav" aria-label="Main">
            {customer ? (
              <>
                <button
                  className={view === "shop" || view === "product" ? "active" : ""}
                  aria-current={view === "shop" || view === "product" ? "page" : undefined}
                  onClick={() => go("shop")}
                >
                  Shop
                </button>
                {SECTION_LINKS.map(([label, id]) => {
                  const active = view === "home" && activeSection === id;
                  return (
                    <button
                      key={id}
                      className={active ? "active" : ""}
                      aria-current={active ? "true" : undefined}
                      onClick={() => section(id)}
                    >
                      {label}
                    </button>
                  );
                })}
              </>
            ) : (
              nav.map(([label, target]) => (
                <button
                  key={target}
                  className={view === target ? "active" : ""}
                  aria-current={view === target ? "page" : undefined}
                  onClick={() => go(target)}
                >
                  {label}
                </button>
              ))
            )}
          </nav>
        )}

        <div className="header-actions">
          {!customer && <span className="role-badge">{role}</span>}
          {customer && (
            <button className="icon-btn desktop-only" aria-label="Search" onClick={() => go("shop")}>
              <Icon name="search" />
            </button>
          )}
          {customer && (
            <div className="account desktop-only" ref={account}>
              <button
                className="icon-btn"
                aria-label={user ? `Account menu for ${user.name}` : "Account menu"}
                aria-expanded={accountOpen}
                onClick={() => setAccountOpen((open) => !open)}
              >
                {user ? <span className="account-initial">{user.name.charAt(0).toUpperCase()}</span> : <Icon name="user" />}
              </button>
              {accountOpen && (
                <div className="account-menu">
                  {user && (
                    <p>
                      <b>{user.name}</b>
                      <small>{role}</small>
                    </p>
                  )}
                  {accountLinks.map(([label, target]) => (
                    <button key={target} onClick={() => go(target)}>
                      {linkText(label, target)}
                    </button>
                  ))}
                  {user && (
                    <button className="logout-button" onClick={logout}>
                      Log out
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          {!customer && user && (
            <div className="session-user desktop-only">
              <b>{user.name}</b>
              <button className="logout-button" onClick={logout}>
                Log out
              </button>
            </div>
          )}
          {customer && user && (
            <button
              className="cart-button"
              aria-label={unreadNotices > 0
                ? `Discount notifications, ${unreadNotices} unread`
                : "Discount notifications"}
              aria-current={view === "discount-notifications" ? "page" : undefined}
              onClick={() => go("discount-notifications")}
            >
              <Icon name="bell" size={19} />
              {noticeBadge && <span className="cart-count" aria-hidden="true">{noticeBadge}</span>}
            </button>
          )}
          {customer && (
            <button
              className="cart-button"
              data-cart-target
              aria-label={`Cart, ${cartCount} item${cartCount === 1 ? "" : "s"}`}
              onClick={() => go("cart")}
            >
              <Icon name="bag" size={19} />
              {cartCount > 0 && (
                <span key={cartCount} className="cart-count">
                  {cartCount}
                </span>
              )}
            </button>
          )}
          <button
            className="icon-btn menu-button"
            aria-label="Menu"
            aria-expanded={mobileOpen}
            onClick={() => setMobileOpen(!mobileOpen)}
          >
            <Icon name={mobileOpen ? "close" : "menu"} />
          </button>
        </div>
      </div>

      {mobileOpen && (
        <nav className="mobile-menu" aria-label="Menu">
          {customer ? (
            <>
              <button
                className={view === "home" && !activeSection ? "active" : ""}
                aria-current={view === "home" && !activeSection ? "page" : undefined}
                onClick={() => go("home")}
              >
                Home
              </button>
              <button
                className={view === "shop" || view === "product" ? "active" : ""}
                aria-current={view === "shop" || view === "product" ? "page" : undefined}
                onClick={() => go("shop")}
              >
                Shop
              </button>
            </>
          ) : (
            nav.map(([label, target]) => (
              <button
                key={target}
                className={view === target ? "active" : ""}
                aria-current={view === target ? "page" : undefined}
                onClick={() => go(target)}
              >
                {label}
              </button>
            ))
          )}
          {customer &&
            SECTION_LINKS.map(([label, id]) => {
              const active = view === "home" && activeSection === id;
              return (
                <button
                  key={id}
                  className={active ? "active" : ""}
                  aria-current={active ? "true" : undefined}
                  onClick={() => section(id)}
                >
                  {label}
                </button>
              );
            })}
          {customer &&
            accountLinks.map(([label, target]) => (
              <button
                key={target}
                className={view === target ? "active" : ""}
                aria-current={view === target ? "page" : undefined}
                onClick={() => go(target)}
              >
                {linkText(label, target)}
              </button>
            ))}
          {user && (
            <button className="logout-button" onClick={logout}>
              Log out ({user.name})
            </button>
          )}
        </nav>
      )}
    </header>
  );
}
