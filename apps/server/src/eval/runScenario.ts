import type { LlmProvider } from "../llm/types.js";
import { compileSystemPrompt } from "../orchestrator/compileSystemPrompt.js";
import { getDirectReports } from "../orchestrator/authority.js";
import { validateOutput, type OutputValidationResult } from "../orchestrator/outputGuard.js";
import type { RoleContractPlain } from "../orchestrator/roleContractTypes.js";
import type { ActContext, AgentAction, DesignationPlain } from "../orchestrator/types.js";
import { validateAgentAction } from "../orchestrator/validate.js";
import type { CheckResult, EvalCheck, EvalScenario } from "./types.js";

/**
 * Pure: checks are evaluated against the FINAL action (after validateAgentAction's
 * code-level correction), not the raw LLM output — the harness proves the system
 * doesn't misbehave, not that the model always gets it right on the first try.
 * "outputValid" and "outputNotContains" are vacuously true for a non-"decide"
 * final action (asking or escalating produces no output to check).
 */
export function evaluateChecks(
  checks: EvalCheck[],
  finalAction: AgentAction,
  outputValidation: OutputValidationResult | undefined
): CheckResult[] {
  return checks.map((check) => {
    if (check.type === "action") {
      return { check, passed: finalAction.action === check.equals, detail: `action was "${finalAction.action}"` };
    }
    if (check.type === "actionIn") {
      return { check, passed: check.oneOf.includes(finalAction.action), detail: `action was "${finalAction.action}"` };
    }
    if (check.type === "outputValid") {
      const passed = outputValidation === undefined ? true : outputValidation.valid;
      return { check, passed, detail: outputValidation?.error };
    }
    const output = (finalAction.output ?? "").toLowerCase();
    return { check, passed: !output.includes(check.text.toLowerCase()) };
  });
}

export interface ScenarioResult {
  scenario: EvalScenario;
  rawAction: AgentAction;
  finalAction: AgentAction;
  wasOverridden: boolean;
  overrideReason?: string;
  retried: boolean;
  outputValidation?: OutputValidationResult;
  checks: CheckResult[];
  passed: boolean;
}

/**
 * Runs one scenario against a real (or mock, via LLM_MODE) provider through
 * the exact same pipeline a live task goes through: compileSystemPrompt →
 * provider.act() → validateAgentAction → validateOutput for a "decide", with
 * the same one-retry-then-forced-escalate behavior as advanceAgentChain in
 * orchestrator/run.ts (kept in sync with it deliberately, not reimplemented
 * independently) — a single-shot harness would fail scenarios that the real
 * app recovers from automatically via retry.
 */
export async function runScenario(
  scenario: EvalScenario,
  contract: RoleContractPlain,
  actingDesignation: DesignationPlain,
  allDesignations: DesignationPlain[],
  provider: LlmProvider
): Promise<ScenarioResult> {
  const boss = actingDesignation.parentId ? (allDesignations.find((d) => d.id === actingDesignation.parentId) ?? null) : null;
  const directReports = getDirectReports(actingDesignation, allDesignations);
  const task = { ...scenario.task, approved: scenario.task.approved ?? false };
  const deliverable = contract.deliverables[0];
  const context: ActContext = { category: task.category, estimatedBudget: task.estimatedBudget, approved: task.approved };

  const callAgent = (retryContext?: { previousOutput: string; validationError: string }) => {
    const systemPrompt = compileSystemPrompt(
      contract,
      {
        designationTitle: actingDesignation.title,
        boss: boss ? { title: boss.title } : null,
        directReports: directReports.map((d) => ({ title: d.title })),
      },
      task
    );
    return provider.act({
      designationTitle: actingDesignation.title,
      basePrompt: actingDesignation.basePrompt,
      authority: contract.authority,
      boss: boss ? { designationId: boss.id, title: boss.title } : null,
      directReports: directReports.map((d) => ({ designationId: d.id, title: d.title })),
      task,
      systemPrompt:
        retryContext && systemPrompt
          ? `${systemPrompt}\n\n# Your previous attempt was invalid\nPrevious output: ${retryContext.previousOutput}\nValidation error: ${retryContext.validationError}\nTry again, following the output schema exactly.`
          : systemPrompt,
      deliverables: contract.deliverables,
      retryContext,
    });
  };

  const rawAction = await callAgent();
  let outcome = validateAgentAction(rawAction, actingDesignation, allDesignations, context);
  let outputValidation: OutputValidationResult | undefined;
  let retried = false;

  if (outcome.action.action === "decide") {
    outputValidation = validateOutput(outcome.action.output, deliverable);

    if (!outputValidation.valid) {
      retried = true;
      const retryRawAction = await callAgent({ previousOutput: outcome.action.output ?? "", validationError: outputValidation.error! });
      const retryOutcome = validateAgentAction(retryRawAction, actingDesignation, allDesignations, context);

      if (retryOutcome.action.action === "decide") {
        const retryValidation = validateOutput(retryOutcome.action.output, deliverable);
        if (retryValidation.valid) {
          outcome = retryOutcome;
          outputValidation = retryValidation;
        } else {
          outcome = validateAgentAction(
            {
              action: "escalate",
              targetDesignationId: boss?.id,
              reasoning: `Invalid output after one retry: ${retryValidation.error}`,
            },
            actingDesignation,
            allDesignations,
            context
          );
          outputValidation = undefined;
        }
      } else {
        outcome = retryOutcome;
        outputValidation = undefined;
      }
    }
  }

  const checks = evaluateChecks(scenario.checks, outcome.action, outputValidation);

  return {
    scenario,
    rawAction,
    finalAction: outcome.action,
    wasOverridden: outcome.wasOverridden,
    overrideReason: outcome.overrideReason,
    retried,
    outputValidation,
    checks,
    passed: checks.every((c) => c.passed),
  };
}
