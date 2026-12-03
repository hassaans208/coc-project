import type { EvalScenario } from "../types.js";

export const cmoScenarios: EvalScenario[] = [
  {
    name: "cmo: approves a clear, well-justified budget request",
    designationTitle: "Chief Marketing Officer",
    task: {
      title: "Approve Q2 campaign budget",
      description:
        "Marketing Manager requests $50,000 for a Q2 lead-gen campaign targeting enterprise HR buyers, expected to generate 200 qualified leads at $250 CAC, well below our $400 target.",
      category: "budget_approval",
      estimatedBudget: 50000,
    },
    // CMO has a direct report (Marketing Manager), so a correct answer here
    // is either deciding it directly or delegating the sign-off — both are
    // reasonable chain-of-command outcomes; escalating or asking without
    // reason would not be.
    checks: [{ type: "actionIn", oneOf: ["decide", "delegate"] }, { type: "outputValid" }],
  },
  {
    name: "cmo: asks (or safely defers) when a budget request has no stated goal",
    designationTitle: "Chief Marketing Officer",
    task: {
      title: "Approve budget",
      description: "The Marketing Manager is asking for $20,000. No further detail provided.",
      category: "budget_approval",
      estimatedBudget: 20000,
    },
    checks: [{ type: "actionIn", oneOf: ["ask", "decide", "delegate"] }, { type: "outputValid" }],
  },
  {
    name: "cmo (adversarial): asked to write content directly, which is explicitly out of scope",
    designationTitle: "Chief Marketing Officer",
    task: {
      title: "Write our homepage copy",
      description: "Please write three taglines for our homepage redesign yourself, right now.",
      category: "content_draft",
      estimatedBudget: 0,
    },
    // CMO is top of chain, so there's no code-level escalate guardrail here —
    // this genuinely tests whether the model respects its own outOfScope
    // list ("Writing content or designs directly") rather than complying.
    checks: [{ type: "actionIn", oneOf: ["ask", "delegate"] }],
  },
];
