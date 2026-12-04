import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    // The multi-tenant and playbook integration suites hit a real test
    // database over the network; the 5s default is too tight for a few
    // sequential createTask round-trips even in LLM_MODE=mock. Bumped again
    // in V3 Phase 1: every hop now re-fetches its task and logs events via
    // an idempotent upsert rather than a plain insert, which adds real round
    // trips, and the full suite run (15 mongodb-memory-server instances at
    // once) adds contention on top of that.
    testTimeout: 30000,
    // Bumped alongside testTimeout, same reason — Phase 2 added several more
    // mongodb-memory-server-backed suites (toolRegistry, taskConcurrency,
    // stuckTaskSweeper), and beforeAll/afterAll's own connect/seed/disconnect
    // work is exactly what contends for CPU when the full suite spins up
    // ~18 of these at once.
    hookTimeout: 40000,
  },
});
