import * as Sentry from "@sentry/node";
import { logger } from "./logger.js";

/**
 * No-op unless SENTRY_DSN is set — the default for every environment
 * without a configured Sentry project, including every test run. Call
 * once, early, from each process's bootstrap module (bootstrapApi.ts /
 * bootstrapWorker.ts) — unlike tracing.ts's instrumentation, Sentry's
 * error-capture doesn't need to run before other modules are imported
 * (captureException is an explicit call, not a patched library hook), but
 * initializing alongside tracing keeps both "only turns on if configured"
 * setup steps in one obvious place.
 */
export function initSentry(serviceName: "api" | "worker"): void {
  const dsn = process.env.SENTRY_DSN;
  if (!dsn) return;
  Sentry.init({ dsn, environment: process.env.NODE_ENV ?? "development", serverName: `chain-of-command-${serviceName}` });
  logger.info(`sentry: initialized for ${serviceName}`);
}

/** Safe to call whether or not initSentry() ran — Sentry's SDK no-ops captureException when it was never initialized. */
export function captureException(err: unknown): void {
  Sentry.captureException(err);
}
