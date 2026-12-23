import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // Route handlers import "server-only", which throws outside a React server build.
      "server-only": fileURLToPath(new URL("./src/test/server-only.ts", import.meta.url)),
    },
  },
  // Unit tests only; e2e/ runs under Playwright (pnpm e2e).
  test: { environment: "node", include: ["src/**/*.test.ts"] },
});
