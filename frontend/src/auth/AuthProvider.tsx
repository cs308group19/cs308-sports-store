import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ApiError, apiFetch } from "../lib/api";
import { supabase } from "../lib/supabase";
import { fetchCurrentUser, saveProfileDetails } from "./profileApi";
import type { ProfileDetailsUpdate } from "./profileFields";
import { normalizeEmail, signInErrorMessage } from "./signIn";
import type { RegisterInput, SessionUser } from "./types";

interface AuthContextValue {
  user: SessionUser | null;
  /** True until the saved session (if any) has been checked. */
  loading: boolean;
  signIn: (email: string, password: string) => Promise<SessionUser>;
  register: (input: RegisterInput) => Promise<void>;
  signOut: () => Promise<void>;
  /** SCRUM-124. Saves the tax ID and/or home address and shows the saved values everywhere. */
  updateProfile: (changes: ProfileDetailsUpdate) => Promise<SessionUser>;
  /** SCRUM-124. Reloads the profile, e.g. after the first order filled in the missing details. */
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * SCRUM-118. How long the page waits for the saved session to be checked. If the sign-in service
 * does not answer, the store opens as for a guest instead of showing nothing; the check goes on in
 * the background and signs the person in when it finishes.
 */
export const SESSION_CHECK_LIMIT_MS = 8_000;

/**
 * Ends the session in this browser only. The default "global" scope would also sign the user out
 * on every other device. With "local", supabase-js removes the stored session before it calls the
 * server, so a network or server error cannot leave this browser signed in; the error only means
 * the refresh token could not be revoked server side.
 */
async function signOutLocally() {
  const { error } = await supabase.auth.signOut({ scope: "local" });
  if (error) console.warn("Signed out locally, but the server could not revoke the session:", error);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  // Read from the auth listener, which must not depend on React state.
  const userIdRef = useRef<string | null>(null);
  // While signIn runs it loads the profile itself, so the listener leaves its SIGNED_IN alone.
  const signingInRef = useRef(false);

  const applyUser = useCallback((next: SessionUser | null) => {
    userIdRef.current = next?.id ?? null;
    setUser(next);
  }, []);

  // Restore the saved session on page load. The role always comes from the backend.
  useEffect(() => {
    let cancelled = false;

    // Loads the profile for the session that is stored now (another tab may have changed it).
    const syncWithStoredSession = async () => {
      const { data } = await supabase.auth.getSession();
      const sessionUserId = data.session?.user.id ?? null;
      if (cancelled || sessionUserId === userIdRef.current) return;
      if (!sessionUserId) {
        applyUser(null);
        return;
      }
      try {
        const current = await fetchCurrentUser();
        const latest = await supabase.auth.getSession();
        // Ignore the answer if the session changed again while the request was running.
        if (!cancelled && latest.data.session?.user.id === current.id) applyUser(current);
      } catch (error) {
        // A rejected token means the session is dead. If the server is just unreachable, keep it.
        if (error instanceof ApiError && error.status === 401) await signOutLocally();
        if (!cancelled) applyUser(null);
      }
    };

    void syncWithStoredSession().finally(() => {
      if (!cancelled) setLoading(false);
    });
    const giveUpWaiting = setTimeout(() => {
      if (!cancelled) setLoading(false);
    }, SESSION_CHECK_LIMIT_MS);

    // Only synchronous work here: calling Supabase from this callback can deadlock, so the
    // profile is loaded in a later task.
    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "INITIAL_SESSION" || signingInRef.current) return;
      const sessionUserId = session?.user.id ?? null;
      if (sessionUserId === userIdRef.current) return;
      // Someone signed out, or signed in as someone else in another tab. Stop showing the old
      // identity right away, so the UI never runs as a different user than the token in use.
      applyUser(null);
      if (sessionUserId) setTimeout(() => void syncWithStoredSession(), 0);
    });
    return () => {
      cancelled = true;
      clearTimeout(giveUpWaiting);
      listener.subscription.unsubscribe();
    };
  }, [applyUser]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      signingInRef.current = true;
      try {
        const { error } = await supabase.auth.signInWithPassword({
          email: normalizeEmail(email),
          password,
        });
        if (error) throw new Error(signInErrorMessage(error));
        try {
          const current = await fetchCurrentUser();
          applyUser(current);
          return current;
        } catch (failure) {
          await signOutLocally();
          applyUser(null);
          throw failure;
        }
      } finally {
        signingInRef.current = false;
      }
    },
    [applyUser],
  );

  const register = useCallback(async (input: RegisterInput) => {
    await apiFetch("/auth/register", { method: "POST", body: input, auth: false });
  }, []);

  const signOut = useCallback(async () => {
    await signOutLocally();
    applyUser(null);
  }, [applyUser]);

  const updateProfile = useCallback(
    async (changes: ProfileDetailsUpdate) => {
      const userId = userIdRef.current;
      if (!userId) throw new ApiError(401, "Please sign in again.");
      const updated = await saveProfileDetails(changes, userId);
      // Ignore the answer if someone else signed in while it was saving.
      if (userIdRef.current === updated.id) applyUser(updated);
      return updated;
    },
    [applyUser],
  );

  const refreshUser = useCallback(async () => {
    const userId = userIdRef.current;
    if (!userId) return;
    const current = await fetchCurrentUser();
    if (userIdRef.current === userId && current.id === userId) applyUser(current);
  }, [applyUser]);

  const value = useMemo(
    () => ({ user, loading, signIn, register, signOut, updateProfile, refreshUser }),
    [user, loading, signIn, register, signOut, updateProfile, refreshUser],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside <AuthProvider>");
  return context;
}
