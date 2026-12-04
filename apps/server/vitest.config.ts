import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    // Locally these suites hit the real dev database over the network; in
    // CI (see globalSetup.ts) it's a local mongodb-memory-server instance
    // instead, but the timeouts below were tuned against the slower,
    // real-network case, so they're generous either way. The 5s default is
    // too tight for a few sequential createTask round-trips even in
    // LLM_MODE=mock. Bumped again in V3 Phase 1: every hop now re-fetches
    // its task and logs events via an idempotent upsert rather than a plain
    // insert, which adds real round trips, and running the full suite (19
    // of these files at once) adds contention on top of that.
    testTimeout: 30000,
    // Bumped alongside testTimeout, same reason — Phase 2 added several more
    // DB-backed suites (toolRegistry, taskConcurrency, stuckTaskSweeper),
    // and beforeAll/afterAll's own connect/seed/disconnect work is exactly
    // what contends for CPU when the full suite spins up that many at once.
    hookTimeout: 40000,
    globalSetup: "./src/test/globalSetup.ts",
  },
});
