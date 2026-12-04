import { google } from "@ai-sdk/google";
import { generateObject } from "ai";
import { z } from "zod";
import { RateLimiter } from "./rateLimiter.js";
import type { ActInput, AgentAction, ClassifyInput, ClassifyResult, LlmProvider } from "./types.js";
import { logger } from "../logger.js";
import { withSpan } from "../tracing.js";
import { recordLlmCall } from "../metrics.js";

const classifySchema = z.object({
  category: z.string(),
  department: z.string(),
  estimatedBudget: z.number(),
  urgency: z.enum(["LOW", "MEDIUM", "HIGH"]),
  summary: z.string(),
});

const actSchema = z.object({
  action: z.enum(["decide", "delegate", "escalate", "ask"]),
  targetDesignationId: z.string().optional(),
  reasoning: z.string(),
  output: z.string().optional(),
  question: z.string().optional(),
});

let limiter: RateLimiter | null = null;

function getLimiter(): RateLimiter {
  if (!limiter) {
    const parsed = Number(process.env.GEMINI_RPM);
    const rpm = Number.isFinite(parsed) && parsed > 0 ? parsed : 10;
    limiter = new RateLimiter(rpm);
  }
  return limiter;
}

function getModel() {
  const modelName = process.env.GEMINI_MODEL;
  if (!modelName) {
    throw new Error("GEMINI_MODEL is not set");
  }
  return google(modelName);
}

// 429 = rate limited; 503 = Gemini's own "model overloaded" response, observed
// in practice even for valid, available models under heavy demand.
const RETRYABLE_STATUSES = new Set([429, 503]);

async function withRetry429<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    const status = (err as { statusCode?: number; status?: number })?.statusCode ?? (err as { status?: number })?.status;
    if (status !== undefined && RETRYABLE_STATUSES.has(status)) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      return fn();
    }
    throw err;
  }
}

function buildClassifyPrompt(input: ClassifyInput): string {
  return [
    "Classify this task request into structured JSON.",
    `Valid departments: ${input.departments.join(", ")}`,
    `Known categories (reuse one if it fits, else propose a short snake_case category): ${input.categories.join(", ")}`,
    `Task: """${input.rawText}"""`,
  ].join("\n");
}

function buildActPrompt(input: ActInput): string {
  const lines = [
    `You are the ${input.designationTitle}.`,
    input.basePrompt,
    input.personaPrompt ?? "",
    `Your authority: max budget ${input.authority.maxBudget}, categories you can decide: ${input.authority.canDecide.join(", ")}.`,
    input.boss ? `Your boss: ${input.boss.title} (designationId: ${input.boss.designationId}).` : "You are at the top of the chain of command.",
    input.directReports.length > 0
      ? `Your direct reports: ${input.directReports.map((r) => `${r.title} (designationId: ${r.designationId})`).join(", ")}.`
      : "You have no direct reports.",
    `Task: "${input.task.title}" — ${input.task.description}`,
    `Category: ${input.task.category}. Estimated budget: ${input.task.estimatedBudget}.`,
    input.task.approved
      ? "This task's budget has already been approved by a superior. Do NOT escalate for budget reasons. If you have a direct report suited to executing this work, delegate it to them; otherwise decide yourself."
      : "",
    "Respond with one action: \"decide\" (you handle it yourself), \"delegate\" (hand it to a direct report by designationId), \"escalate\" (send it to your boss by designationId), or \"ask\" (send a clarifying question back to the requester, in the `question` field, instead of guessing). Include your reasoning.",
  ];
  return lines.filter(Boolean).join("\n");
}

const REQUEST_TIMEOUT_MS = 20_000;

export const geminiProvider: LlmProvider = {
  async classify(input: ClassifyInput): Promise<ClassifyResult> {
    return withSpan("llm.classify", async () => {
      const start = Date.now();
      let ok = true;
      try {
        const { object } = await getLimiter().schedule(() =>
          withRetry429(() =>
            generateObject({
              model: getModel(),
              schema: classifySchema,
              prompt: buildClassifyPrompt(input),
              abortSignal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
            })
          )
        );
        return object;
      } catch (err) {
        ok = false;
        throw err;
      } finally {
        recordLlmCall("google", "classify", (Date.now() - start) / 1000, ok);
        logger.info({ durationMs: Date.now() - start, queueLength: getLimiter().queueLength, ok }, "[llm] classify");
      }
    });
  },

  async act(input: ActInput): Promise<AgentAction> {
    return withSpan("llm.act", async () => {
      const start = Date.now();
      let ok = true;
      try {
        const { object } = await getLimiter().schedule(() =>
          withRetry429(() =>
            generateObject({
              model: getModel(),
              schema: actSchema,
              prompt: input.systemPrompt ?? buildActPrompt(input),
              abortSignal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
            })
          )
        );
        return object;
      } catch (err) {
        ok = false;
        throw err;
      } finally {
        recordLlmCall("google", "act", (Date.now() - start) / 1000, ok);
        logger.info({ durationMs: Date.now() - start, queueLength: getLimiter().queueLength, ok }, "[llm] act");
      }
    });
  },
};
