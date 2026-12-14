import React from "react";
import ReactDOM from "react-dom/client";
import { missingEnv } from "./config/env";
import { SetupMessage } from "./config/SetupMessage";
import { ErrorBoundary } from "./components/ui/ErrorBoundary";
import { syncTabVisibility } from "./utils/tabVisibility";
import "./styles/fonts.css";
import "./styles/global.css";

const root = ReactDOM.createRoot(document.getElementById("root")!);

// SCRUM-118. While the tab is hidden, every animation pauses.
document.addEventListener("visibilitychange", () => syncTabVisibility());
syncTabVisibility();

// SCRUM-67. Check the settings before loading the app: lib/supabase throws while it loads when
// they are missing, which used to leave a blank page. The app is imported only after the check.
const missing = missingEnv(import.meta.env);
const confirmationToken =
  window.location.pathname === "/auth/confirm"
    ? new URLSearchParams(window.location.hash.slice(1)).get("confirm-email") ?? ""
    : null;

if (missing.length > 0) {
  console.error(
    `Missing frontend settings: ${missing.join(", ")}. Copy frontend/.env.example to frontend/.env.`,
  );
  root.render(<SetupMessage missing={missing} />);
} else if (confirmationToken !== null) {
  void import("./pages/auth/ConfirmEmailPage").then(({ ConfirmEmailPage }) => {
    root.render(<ConfirmEmailPage tokenHash={confirmationToken} />);
  });
} else {
  // Not top-level await: the default Vite build target does not support it.
  void Promise.all([import("./App"), import("./auth/AuthProvider")]).then(
    ([{ default: App }, { AuthProvider }]) => {
      root.render(
        <React.StrictMode>
          {/* The last safety net: if the app itself cannot draw, say so instead of showing nothing. */}
          <ErrorBoundary>
            <AuthProvider>
              <App />
            </AuthProvider>
          </ErrorBoundary>
        </React.StrictMode>,
      );
    },
  );
}
