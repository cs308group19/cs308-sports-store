import { useEffect, useState } from "react";
import { type View } from "../../app/navigation";
import { type CategorySummary, fetchCategories } from "../../services/productApi";
import { footerSports } from "./footerSports";
import type { HomeSection } from "./Header";

export function Footer({
  navigate,
  openCategory,
  goToSection,
  signedIn,
}: {
  navigate: (v: View) => void;
  openCategory: (slug: string) => void;
  goToSection: (section: HomeSection) => void;
  signedIn: boolean;
}) {
  const [categories, setCategories] = useState<CategorySummary[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetchCategories()
      .then((list) => {
        if (!cancelled) setCategories(list);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <footer>
      <div className="footer-main">
        <div>
          <b>Shop</b>
          <button onClick={() => navigate("shop")}>All products</button>
          <button onClick={() => goToSection("drop")}>New this week</button>
          <button onClick={() => goToSection("brands")}>Brands</button>
          <button onClick={() => goToSection("sale")}>Sale</button>
        </div>
        <div>
          <b>Sports</b>
          {footerSports(categories).map((sport) => (
            <button key={sport.slug} onClick={() => openCategory(sport.slug)}>
              {sport.name}
            </button>
          ))}
        </div>
        <div>
          <b>Account</b>
          {!signedIn && <button onClick={() => navigate("login")}>Sign in</button>}
          <button onClick={() => navigate("profile")}>My profile</button>
          <button onClick={() => navigate("orders")}>My orders</button>
          <button onClick={() => navigate("returns")}>My returns</button>
          <button onClick={() => navigate("wishlist")}>Wishlist</button>
          <button onClick={() => navigate("cart")}>Cart</button>
          <button onClick={() => goToSection("guides")}>Guides</button>
        </div>
        <div>
          <b>RALLY</b>
          <p>Authentic gear from the brands you trust.</p>
          <p>CS308 Team 19 · Sabancı University</p>
        </div>
      </div>
      <div className="footer-bottom">
        <span>© {new Date().getFullYear()} RALLY · Every brand, every game</span>
        <span>Payments are simulated for the course demo</span>
      </div>
    </footer>
  );
}
