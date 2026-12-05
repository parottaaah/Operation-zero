import { defineConfig } from "vitest/config";

/**
 * Unit-test runner config, kept separate from `vite.config.ts` so the production
 * build never carries test-only settings.
 *
 * No React plugin here: the JSX transform comes from `tsconfig.json`
 * ("jsx": "react-jsx"), which esbuild honours, and Fast Refresh has no meaning
 * under jsdom.
 */
export default defineConfig({
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["./src/test/setup.ts"],
    // Assertions are imported from `vitest` explicitly; no globals needed.
    globals: false,
    restoreMocks: true,
  },
});
