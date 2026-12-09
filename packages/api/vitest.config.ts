import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Jede Testdatei startet ein eigenes PostgreSQL in WebAssembly (PGlite) und spielt alle
    // Migrationen ein, parallel in mehreren Workern. Das dauert länger als die Standardgrenzen.
    hookTimeout: 60_000,
    testTimeout: 30_000,
  },
});
