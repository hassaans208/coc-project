import { describe, expect, it } from "vitest";
import pino from "pino";
import { REDACTED_PATHS } from "./logger.js";

/** Builds a fresh logger writing to an in-memory sink, so each test can inspect exactly what was emitted. */
function loggerWithSink() {
  const lines: string[] = [];
  const sink = { write: (line: string) => lines.push(line) };
  const testLogger = pino({ redact: { paths: REDACTED_PATHS, censor: "[REDACTED]" } }, sink);
  return { testLogger, lines };
}

describe("logger redaction", () => {
  const sensitiveFields: Record<string, string> = {
    apiKey: "sk-live-abc123",
    token: "xoxb-bot-token-xyz",
    secret: "super-secret-value",
    password: "hunter2",
    encryptedBotToken: "encrypted-blob",
    authTag: "auth-tag-bytes",
    systemPrompt: "You are the CMO. Full compiled prompt text.",
    basePrompt: "Base role prompt text.",
    personaPrompt: "Persona flavor text.",
    rawText: "The raw task description text.",
    email: "someone@example.com",
  };

  it.each(Object.entries(sensitiveFields))("redacts a top-level %s field", (field, value) => {
    const { testLogger, lines } = loggerWithSink();
    testLogger.info({ [field]: value }, "test message");

    expect(lines).toHaveLength(1);
    const logged = JSON.parse(lines[0]);
    expect(logged[field]).toBe("[REDACTED]");
    expect(lines[0]).not.toContain(value);
  });

  it.each(Object.entries(sensitiveFields))("redacts a one-level-nested %s field", (field, value) => {
    const { testLogger, lines } = loggerWithSink();
    testLogger.info({ context: { [field]: value } }, "test message");

    expect(lines).toHaveLength(1);
    const logged = JSON.parse(lines[0]);
    expect(logged.context[field]).toBe("[REDACTED]");
    expect(lines[0]).not.toContain(value);
  });

  it("leaves ordinary, non-sensitive fields untouched", () => {
    const { testLogger, lines } = loggerWithSink();
    testLogger.info({ orgId: "org_1", taskId: "task_1", jobId: "42" }, "test message");

    const logged = JSON.parse(lines[0]);
    expect(logged.orgId).toBe("org_1");
    expect(logged.taskId).toBe("task_1");
    expect(logged.jobId).toBe("42");
  });
});
