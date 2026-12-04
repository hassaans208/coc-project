import pino from "pino";
import { trace } from "@opentelemetry/api";

/**
 * Every path pino checks against each logged object, redacting secrets,
 * tokens, full prompts, and anything else that shouldn't end up in
 * aggregated logs — tested directly in logger.test.ts against a sample
 * object containing each one. `*` matches any key at that nesting level
 * (pino's own wildcard syntax), so this covers a field however deep it's
 * nested one level under the log call's top-level keys, which is how
 * every call site in this codebase actually shapes its log objects
 * (flat metadata, no deeper nesting worth special-casing).
 */
export const REDACTED_PATHS = [
  "apiKey",
  "*.apiKey",
  "token",
  "*.token",
  "secret",
  "*.secret",
  "password",
  "*.password",
  "encryptedBotToken",
  "*.encryptedBotToken",
  "authTag",
  "*.authTag",
  "systemPrompt",
  "*.systemPrompt",
  "basePrompt",
  "*.basePrompt",
  "personaPrompt",
  "*.personaPrompt",
  "rawText",
  "*.rawText",
  "email",
  "*.email",
];

export const logger = pino({
  level: process.env.LOG_LEVEL ?? "info",
  redact: {
    paths: REDACTED_PATHS,
    censor: "[REDACTED]",
  },
  // Every line gets traceId/spanId whenever one's active — this is what
  // lets the same trace id show up in both the API's and worker's log
  // lines for one task: createTask's root span (and each hop's own job
  // span, extracted from the propagated context) is active for the whole
  // duration of the work that logs these lines. A no-op (empty object,
  // nothing added) when tracing itself is a no-op (no OTEL_EXPORTER_OTLP_ENDPOINT).
  mixin() {
    const spanContext = trace.getActiveSpan()?.spanContext();
    return spanContext ? { traceId: spanContext.traceId, spanId: spanContext.spanId } : {};
  },
});
