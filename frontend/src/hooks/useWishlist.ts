import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { changeWishlistItem, fetchWishlist, mergeGuestWishlist } from "../services/wishlistApi";
import type { Product } from "../types/models";
import { isInWishlist, toggleWishlistItem } from "../utils/wishlist";
import type { Notify } from "../components/ui/Toast";

type WishlistOwner = { userId: string | null; pending: boolean };

type WishlistState =
  | { owner: WishlistOwner; status: "loading" | "error" }
  | { owner: WishlistOwner; status: "ready"; items: Product[]; saving: boolean };

export function useWishlist(userId: string | null) {
  const [guestItems, setGuestItems] = useState<Product[]>([]);
  const pendingGuestItems = useRef(new Map<string, Product[]>());
  const owner = useMemo<WishlistOwner>(() => ({ userId, pending: false }), [userId]);
  const activeOwner = useRef<WishlistOwner | null>(null);
  const [state, setState] = useState<WishlistState | null>(null);
  const current = state?.owner === owner ? state : null;

  useLayoutEffect(() => {
    activeOwner.current = owner;
    return () => { activeOwner.current = null; };
  }, [owner]);

  useEffect(() => {
    if (!userId || guestItems.length === 0) return;
    // Only the customer who just signed in may import this guest session's saves.
    const previous = pendingGuestItems.current.get(userId) ?? [];
    pendingGuestItems.current.set(userId, [...previous, ...guestItems]);
    setGuestItems([]);
  }, [userId, guestItems]);

  const reload = useCallback(async () => {
    if (!owner.userId || owner.pending) return null;
    const id = owner.userId;
    owner.pending = true;
    setState({ owner, status: "loading" });
    try {
      const guest = pendingGuestItems.current.get(id);
      const items = guest ? await mergeGuestWishlist(id, guest) : await fetchWishlist(id);
      if (pendingGuestItems.current.get(id) === guest) pendingGuestItems.current.delete(id);
      if (activeOwner.current === owner) setState({ owner, status: "ready", items, saving: false });
      return items;
    } catch {
      if (activeOwner.current === owner) setState({ owner, status: "error" });
      return null;
    } finally {
      owner.pending = false;
    }
  }, [owner]);

  useEffect(() => { void reload(); }, [reload]);

  const toggle = async (product: Product, notify: Notify) => {
    if (!owner.userId) {
      const { items, saved } = toggleWishlistItem(guestItems, product);
      setGuestItems(items);
      notify(saved ? "Saved for this visit. Sign in for discount notifications." : "Removed from your wishlist");
      return;
    }

    if (owner.pending) return;
    const itemsBefore = current?.status === "ready" ? current.items : await reload();
    if (activeOwner.current !== owner) return;
    if (!itemsBefore) {
      notify("Could not load your wishlist. Please try again.", "warning");
      return;
    }

    const saved = !isInWishlist(itemsBefore, product.id);
    owner.pending = true;
    setState({ owner, status: "ready", items: itemsBefore, saving: true });
    try {
      const items = await changeWishlistItem(owner.userId, product.id, saved);
      if (activeOwner.current !== owner) return;
      setState({ owner, status: "ready", items, saving: false });
      notify(saved ? "Saved to your wishlist" : "Removed from your wishlist");
    } catch {
      if (activeOwner.current !== owner) return;
      setState({ owner, status: "ready", items: itemsBefore, saving: false });
      notify("Could not update your wishlist. Please try again.", "warning");
    } finally {
      owner.pending = false;
    }
  };

  return {
    items: userId ? current?.status === "ready" ? current.items : [] : guestItems,
    loading: Boolean(userId && (!current || current.status === "loading")),
    error: current?.status === "error",
    saving: current?.status === "ready" && current.saving,
    reload,
    toggle,
  };
}
