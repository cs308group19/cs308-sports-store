import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  type DiscountNotice,
  fetchDiscountNotices,
  markDiscountNoticeRead,
} from "../services/wishlistApi";

type NoticeOwner = { userId: string | null; request: number };

export function useDiscountNotices(userId: string | null) {
  const owner = useMemo<NoticeOwner>(() => ({ userId, request: 0 }), [userId]);
  const activeOwner = useRef<NoticeOwner | null>(null);
  const [result, setResult] = useState<{ owner: NoticeOwner; items: DiscountNotice[]; error: boolean }>();
  const current = result?.owner === owner ? result : null;

  useLayoutEffect(() => {
    activeOwner.current = owner;
    return () => { activeOwner.current = null; };
  }, [owner]);

  const reload = useCallback(async () => {
    if (!owner.userId) return;
    const request = ++owner.request;
    try {
      const items = await fetchDiscountNotices(owner.userId);
      if (activeOwner.current === owner && owner.request === request) {
        setResult({ owner, items, error: false });
      }
    } catch {
      if (activeOwner.current === owner && owner.request === request) {
        setResult((previous) => ({
          owner,
          items: previous?.owner === owner ? previous.items : [],
          error: true,
        }));
      }
    }
  }, [owner]);

  useEffect(() => {
    if (!owner.userId) return;
    const refresh = () => { void reload(); };
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [owner, reload]);

  const markRead = async (id: string) => {
    if (!owner.userId) return;
    await markDiscountNoticeRead(owner.userId, id);
    if (activeOwner.current === owner) await reload();
  };

  const items = current?.items ?? [];
  return {
    items,
    loading: Boolean(userId && !current),
    error: current?.error ?? false,
    unread: items.filter(({ isRead }) => !isRead).length,
    reload,
    markRead,
  };
}
