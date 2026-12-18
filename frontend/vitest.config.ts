import { defineConfig } from "vitest/config";

/** Unit tests for the frontend logic that does not need a browser (npm test). */
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
    // Tests mock auth and should never need a shared Supabase project or a local .env.
    env: {
      VITE_SUPABASE_URL: "http://127.0.0.1:54321",
      VITE_SUPABASE_PUBLISHABLE_KEY: "local-test-only",
    },
    restoreMocks: true,
    unstubGlobals: true,
  },
});
