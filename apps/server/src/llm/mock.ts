import type { ActInput, AgentAction, ClassifyInput, ClassifyResult, LlmProvider } from "./types.js";
import { generateSampleFromShape } from "../orchestrator/outputGuard.js";

/**
 * A mock "decide" must produce output that actually passes the output
 * guard — a narrative string would fail validation against any contract
 * that declares a deliverable (every seeded role does, after Phase 2a),
 * turning every mock decision into a spurious retry-then-escalate. A
 * designation with no declared deliverable keeps the old plain-string
 * behavior, since there's nothing to validate against anyway.
 */
function buildMockOutput(input: ActInput): string {
  const deliverable = input.deliverables?.[0];
  if (!deliverable) return `Handled: ${input.task.title}`;
  return JSON.stringify(generateSampleFromShape(deliverable.outputSchema));
}

/**
 * Deterministic canned decisions — no network calls. Used when LLM_MODE=mock
 * (tests, seed demo, and the live-stream fallback if the Gemini quota runs out).
 */
/**
 * Picks a category by keyword rather than always "campaign" — needed once
 * "campaign" can also trigger a Playbook (Phase 3): a plain single-task
 * request like "write a tagline" must still classify as content_draft, not
 * get swept into the campaign playbook just because that's the hardcoded
 * default. Falls back to "campaign" (the old behavior) when nothing matches.
 */
function pickMockCategory(rawText: string, availableCategories: string[]): string {
  const text = rawText.toLowerCase();
  const keywordsByCategory: [string, string[]][] = [
    ["content_draft", ["tagline", "ad copy", "write"]],
    ["design_draft", ["design", "creative", "visual"]],
    ["targeting_plan", ["targeting", "ad spend"]],
    ["budget_approval", ["approve", "budget"]],
  ];
  for (const [category, keywords] of keywordsByCategory) {
    if (availableCategories.includes(category) && keywords.some((k) => text.includes(k))) return category;
  }
  return availableCategories.includes("campaign") ? "campaign" : (availableCategories[0] ?? "campaign");
}

export const mockProvider: LlmProvider = {
  async classify(input: ClassifyInput): Promise<ClassifyResult> {
    const amountMatch = input.rawText.match(/\$?\s*([0-9][0-9,]*)/);
    const estimatedBudget = amountMatch ? Number(amountMatch[1].replace(/,/g, "")) : 0;

    return {
      category: pickMockCategory(input.rawText, input.categories),
      department: input.departments[0] ?? "Marketing",
      estimatedBudget,
      urgency: estimatedBudget > 2000 ? "HIGH" : "MEDIUM",
      summary: input.rawText.slice(0, 140),
    };
  },

  async act(input: ActInput): Promise<AgentAction> {
    const withinBudget = input.task.approved || input.task.estimatedBudget <= input.authority.maxBudget;
    const withinCategory = input.authority.canDecide.includes(input.task.category);

    if (withinBudget && withinCategory) {
      if (input.directReports.length > 0) {
        const target = input.directReports[0];
        return {
          action: "delegate",
          targetDesignationId: target.designationId,
          reasoning: `Within my authority; delegating execution to ${target.title}.`,
        };
      }
      return {
        action: "decide",
        reasoning: "Within my authority and budget; handling directly.",
        output: buildMockOutput(input),
      };
    }

    if (!withinBudget && input.boss) {
      return {
        action: "escalate",
        targetDesignationId: input.boss.designationId,
        reasoning: `Estimated budget ${input.task.estimatedBudget} exceeds my authority of ${input.authority.maxBudget}; escalating to ${input.boss.title}.`,
      };
    }

    if (input.directReports.length > 0) {
      const target = input.directReports[0];
      return {
        action: "delegate",
        targetDesignationId: target.designationId,
        reasoning: `Delegating to ${target.title}.`,
      };
    }

    return {
      action: "decide",
      reasoning: "No further hop possible; deciding.",
      output: buildMockOutput(input),
    };
  },
};
