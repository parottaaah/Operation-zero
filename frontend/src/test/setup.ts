import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// `globals: false` means Testing Library cannot register its own auto-cleanup,
// so unmount every rendered tree between tests here.
afterEach(() => {
  cleanup();
});
