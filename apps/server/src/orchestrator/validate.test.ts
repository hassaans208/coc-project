import { describe, expect, it } from "vitest";
import { validateAgentAction } from "./validate.js";
import { allDesignations, cmo, designer, manager, writer } from "./fixtures.test-helpers.js";

describe("validateAgentAction — decide", () => {
  it("accepts a decide within authority", () => {
    const outcome = validateAgentAction(
      { action: "decide", reasoning: "within budget", output: "done" },
      writer,
      allDesignations,
      { category: "content_draft", estimatedBudget: 300, approved: false }
    );
    expect(outcome.wasOverridden).toBe(false);
    expect(outcome.action.action).toBe("decide");
  });

  it("forces escalate when decide exceeds budget", () => {
    const outcome = validateAgentAction(
      { action: "decide", reasoning: "I'll just handle it", output: "done" },
      manager,
      allDesignations,
      { category: "campaign", estimatedBudget: 5000, approved: false }
    );
    expect(outcome.wasOverridden).toBe(true);
    expect(outcome.action.action).toBe("escalate");
    expect(outcome.action.targetDesignationId).toBe(cmo.id);
  });

  it("forces escalate when decide is outside the designation's category", () => {
    const outcome = validateAgentAction(
      { action: "decide", reasoning: "sure", output: "done" },
      writer,
      allDesignations,
      { category: "design_draft", estimatedBudget: 100, approved: false }
    );
    expect(outcome.wasOverridden).toBe(true);
    expect(outcome.action.action).toBe("escalate");
  });

  it("allows decide over budget when the task is already approved", () => {
    const outcome = validateAgentAction(
      { action: "decide", reasoning: "approved by CMO", output: "done" },
      manager,
      allDesignations,
      { category: "campaign", estimatedBudget: 5000, approved: true }
    );
    expect(outcome.wasOverridden).toBe(false);
    expect(outcome.action.action).toBe("decide");
  });

  it("allows a top-of-chain decide even past its own budget (final authority)", () => {
    const outcome = validateAgentAction(
      { action: "decide", reasoning: "I'm the CMO", output: "done" },
      cmo,
      allDesignations,
      { category: "campaign", estimatedBudget: 2_000_000, approved: false }
    );
    expect(outcome.action.action).toBe("decide");
  });
});

describe("validateAgentAction — escalate", () => {
  it("accepts escalate to the direct parent", () => {
    const outcome = validateAgentAction(
      { action: "escalate", targetDesignationId: cmo.id, reasoning: "over budget" },
      manager,
      allDesignations,
      { category: "campaign", estimatedBudget: 5000, approved: false }
    );
    expect(outcome.wasOverridden).toBe(false);
  });

  it("overrides an escalate aimed at the wrong target to the actual parent", () => {
    const outcome = validateAgentAction(
      { action: "escalate", targetDesignationId: writer.id, reasoning: "mistaken target" },
      manager,
      allDesignations,
      { category: "campaign", estimatedBudget: 5000, approved: false }
    );
    expect(outcome.wasOverridden).toBe(true);
    expect(outcome.action.targetDesignationId).toBe(cmo.id);
  });

  it("suppresses a redundant escalate once the budget is already approved, forcing delegate instead (observed live against Gemini)", () => {
    const outcome = validateAgentAction(
      { action: "escalate", targetDesignationId: cmo.id, reasoning: "budget exceeds my authority, escalating anyway" },
      manager,
      allDesignations,
      { category: "campaign", estimatedBudget: 5000, approved: true }
    );
    expect(outcome.wasOverridden).toBe(true);
    expect(outcome.action.action).toBe("delegate");
    expect([writer.id, designer.id]).toContain(outcome.action.targetDesignationId);
  });

  it("suppresses a redundant escalate when approved and forces decide if there are no direct reports", () => {
    const outcome = validateAgentAction(
      { action: "escalate", targetDesignationId: manager.id, reasoning: "still escalating" },
      writer,
      allDesignations,
      { category: "content_draft", estimatedBudget: 5000, approved: true }
    );
    expect(outcome.wasOverridden).toBe(true);
    expect(outcome.action.action).toBe("decide");
  });

  it("forces decide when escalate is attempted from the top of the chain", () => {
    const outcome = validateAgentAction(
      { action: "escalate", reasoning: "nowhere to go" },
      cmo,
      allDesignations,
      { category: "campaign", estimatedBudget: 5000, approved: false }
    );
    expect(outcome.wasOverridden).toBe(true);
    expect(outcome.action.action).toBe("decide");
  });
});

describe("validateAgentAction — delegate", () => {
  it("accepts delegate to a valid direct report", () => {
    const outcome = validateAgentAction(
      { action: "delegate", targetDesignationId: writer.id, reasoning: "writer should draft this" },
      manager,
      allDesignations,
      { category: "campaign", estimatedBudget: 1000, approved: false }
    );
    expect(outcome.wasOverridden).toBe(false);
  });

  it("rejects delegate to a non-report and escalates instead when ambiguous", () => {
    const outcome = validateAgentAction(
      { action: "delegate", targetDesignationId: cmo.id, reasoning: "wrong direction" },
      manager,
      allDesignations,
      { category: "campaign", estimatedBudget: 1000, approved: false }
    );
    expect(outcome.wasOverridden).toBe(true);
    expect(outcome.action.action).toBe("escalate");
    expect(outcome.action.targetDesignationId).toBe(cmo.id);
  });

  it("corrects delegate to the only direct report when the target is missing", () => {
    const outcome = validateAgentAction(
      { action: "delegate", reasoning: "hand it off" },
      writer,
      allDesignations,
      { category: "content_draft", estimatedBudget: 100, approved: false }
    );
    // writer has no direct reports and a parent -> forced escalate
    expect(outcome.wasOverridden).toBe(true);
    expect(outcome.action.action).toBe("escalate");
  });

  it("delegate to designer is valid for manager", () => {
    const outcome = validateAgentAction(
      { action: "delegate", targetDesignationId: designer.id, reasoning: "designer should mock this up" },
      manager,
      allDesignations,
      { category: "campaign", estimatedBudget: 1000, approved: false }
    );
    expect(outcome.wasOverridden).toBe(false);
    expect(outcome.action.targetDesignationId).toBe(designer.id);
  });
});

describe("validateAgentAction — ask", () => {
  it("passes through unmodified — no authority or target check applies", () => {
    const outcome = validateAgentAction(
      { action: "ask", reasoning: "need more detail", question: "What is the target audience?" },
      writer,
      allDesignations,
      { category: "content_draft", estimatedBudget: 0, approved: false }
    );
    expect(outcome.wasOverridden).toBe(false);
    expect(outcome.action.action).toBe("ask");
    expect(outcome.action.question).toBe("What is the target audience?");
  });

  it("passes through even for a designation with no authority to decide this category", () => {
    const outcome = validateAgentAction(
      { action: "ask", reasoning: "missing audience", question: "Who is this for?" },
      writer,
      allDesignations,
      { category: "campaign", estimatedBudget: 999_999, approved: false }
    );
    expect(outcome.wasOverridden).toBe(false);
    expect(outcome.action.action).toBe("ask");
  });
});
