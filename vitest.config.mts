import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      /*
       * `server-only` is a marker package Next.js understands and a plain Node
       * test runner does not. Aliasing it to an empty module lets the server
       * modules (KYC vision, mailer, Firestore) be unit-tested in Node, which is
       * the only way the provider failover and parsing rules get exercised
       * without a deployment.
       */
      "server-only": fileURLToPath(new URL("./tests/support/server-only.ts", import.meta.url)),
    },
  },
  /*
   * tsconfig sets `jsx: preserve` for Next.js. Vite reads that and then refuses
   * to parse `.tsx`, so the sheet could only be checked by grepping its source.
   * Oxc overrides it here, which lets a test render the real component and read
   * the markup: the difference between "the markup looks right" and "it is
   * right". `esbuild` is the pre-8 name of the same option and is ignored.
   */
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    reporters: "default",
  },
});
