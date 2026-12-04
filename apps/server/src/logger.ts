import pino from "pino";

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
});
