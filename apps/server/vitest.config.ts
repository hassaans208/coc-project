import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    // The multi-tenant integration suite hits a real test database over the
    // network; the 5s default is too tight for a few sequential createTask
    // round-trips even in LLM_MODE=mock.
    testTimeout: 15000,
    hookTimeout: 20000,
  },
});
