import type { ActInput, AgentAction, ClassifyInput, ClassifyResult, LlmProvider } from "./types.js";

/**
 * Deterministic canned decisions — no network calls. Used when LLM_MODE=mock
 * (tests, seed demo, and the live-stream fallback if the Gemini quota runs out).
 */
export const mockProvider: LlmProvider = {
  async classify(input: ClassifyInput): Promise<ClassifyResult> {
    const amountMatch = input.rawText.match(/\$?\s*([0-9][0-9,]*)/);
    const estimatedBudget = amountMatch ? Number(amountMatch[1].replace(/,/g, "")) : 0;

    return {
      category: "campaign",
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
        output: `Handled: ${input.task.title}`,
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
      output: `Handled: ${input.task.title}`,
    };
  },
};
