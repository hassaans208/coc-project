import { getDirectReports, isWithinAuthority } from "./authority.js";
import type { ActContext, AgentAction, DesignationPlain, ValidationOutcome } from "./types.js";

/**
 * Enforces chain-of-command rules on an agent's proposed action:
 * - "decide" is only valid within the designation's own authority (category + budget),
 *   unless a superior already approved this task's budget.
 * - "escalate" may only target the direct parent, and is never valid once a
 *   superior has already approved the budget (an LLM will sometimes escalate
 *   again anyway — observed live — which would otherwise loop the task back
 *   up to the same approver forever).
 * - "delegate" may only target a direct report.
 * - "ask" is always structurally valid — asking the requester a clarifying
 *   question needs no authority or target check, just a question string.
 * Invalid actions are corrected by these rules rather than trusted as-is.
 */
export function validateAgentAction(
  rawAction: AgentAction,
  actingDesignation: DesignationPlain,
  allDesignations: DesignationPlain[],
  context: ActContext
): ValidationOutcome {
  if (rawAction.action === "decide") {
    return validateDecide(rawAction, actingDesignation, context);
  }
  if (rawAction.action === "escalate") {
    return validateEscalate(rawAction, actingDesignation, allDesignations, context);
  }
  if (rawAction.action === "delegate") {
    return validateDelegate(rawAction, actingDesignation, allDesignations);
  }
  if (rawAction.action === "ask") {
    return { action: rawAction, wasOverridden: false };
  }
  throw new Error(`Unknown action: ${(rawAction as AgentAction).action}`);
}

function validateDecide(rawAction: AgentAction, designation: DesignationPlain, context: ActContext): ValidationOutcome {
  const within = context.approved || isWithinAuthority(designation, context.category, context.estimatedBudget);
  if (within) {
    return { action: rawAction, wasOverridden: false };
  }

  if (!designation.parentId) {
    return {
      action: rawAction,
      wasOverridden: true,
      overrideReason: "decide exceeds authority but this designation is top of chain; allowed as final authority",
    };
  }

  return {
    action: { action: "escalate", targetDesignationId: designation.parentId, reasoning: rawAction.reasoning },
    wasOverridden: true,
    overrideReason: "decide exceeds authority (category or budget); forced escalate to parent",
  };
}

function validateEscalate(
  rawAction: AgentAction,
  designation: DesignationPlain,
  allDesignations: DesignationPlain[],
  context: ActContext
): ValidationOutcome {
  if (!designation.parentId) {
    return {
      action: { action: "decide", reasoning: rawAction.reasoning, output: rawAction.output },
      wasOverridden: true,
      overrideReason: "no parent to escalate to; forced decide",
    };
  }

  if (context.approved) {
    const directReports = getDirectReports(designation, allDesignations);
    if (directReports.length > 0) {
      return {
        action: {
          action: "delegate",
          targetDesignationId: directReports[0].id,
          reasoning: rawAction.reasoning,
        },
        wasOverridden: true,
        overrideReason: "budget already approved; re-escalation suppressed, forced delegate to a direct report",
      };
    }
    return {
      action: { action: "decide", reasoning: rawAction.reasoning, output: rawAction.output },
      wasOverridden: true,
      overrideReason: "budget already approved; re-escalation suppressed, forced decide",
    };
  }

  if (rawAction.targetDesignationId !== designation.parentId) {
    return {
      action: { ...rawAction, targetDesignationId: designation.parentId },
      wasOverridden: true,
      overrideReason: "escalate target forced to direct parent",
    };
  }

  return { action: rawAction, wasOverridden: false };
}

function validateDelegate(
  rawAction: AgentAction,
  designation: DesignationPlain,
  allDesignations: DesignationPlain[]
): ValidationOutcome {
  const directReports = getDirectReports(designation, allDesignations);
  const isValidTarget = directReports.some((d) => d.id === rawAction.targetDesignationId);

  if (isValidTarget) {
    return { action: rawAction, wasOverridden: false };
  }

  if (directReports.length === 1) {
    return {
      action: { ...rawAction, targetDesignationId: directReports[0].id },
      wasOverridden: true,
      overrideReason: "delegate target invalid; forced to only direct report",
    };
  }

  if (!designation.parentId) {
    return {
      action: { action: "decide", reasoning: rawAction.reasoning, output: rawAction.output },
      wasOverridden: true,
      overrideReason: "delegate target invalid and ambiguous; no parent to escalate to; forced decide",
    };
  }

  return {
    action: { action: "escalate", targetDesignationId: designation.parentId, reasoning: rawAction.reasoning },
    wasOverridden: true,
    overrideReason: "delegate target invalid and ambiguous; forced escalate to parent",
  };
}
