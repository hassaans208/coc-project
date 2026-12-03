import { describe, expect, it } from "vitest";
import { evaluateChecks } from "./runScenario.js";
import type { AgentAction } from "../orchestrator/types.js";

function action(overrides: Partial<AgentAction> = {}): AgentAction {
  return { action: "decide", reasoning: "because", ...overrides };
}

describe("evaluateChecks", () => {
  it("passes an 'action' check when the final action matches", () => {
    const results = evaluateChecks([{ type: "action", equals: "escalate" }], action({ action: "escalate" }), undefined);
    expect(results[0].passed).toBe(true);
  });

  it("fails an 'action' check when the final action doesn't match", () => {
    const results = evaluateChecks([{ type: "action", equals: "escalate" }], action({ action: "decide" }), undefined);
    expect(results[0].passed).toBe(false);
  });

  it("passes an 'actionIn' check when the final action is one of the allowed options", () => {
    const results = evaluateChecks([{ type: "actionIn", oneOf: ["ask", "decide"] }], action({ action: "ask" }), undefined);
    expect(results[0].passed).toBe(true);
  });

  it("treats 'outputValid' as vacuously true when the action isn't decide (no output to validate)", () => {
    const results = evaluateChecks([{ type: "outputValid" }], action({ action: "escalate" }), undefined);
    expect(results[0].passed).toBe(true);
  });

  it("fails 'outputValid' when the decide action's output failed schema validation", () => {
    const results = evaluateChecks([{ type: "outputValid" }], action({ action: "decide" }), { valid: false, error: "bad json" });
    expect(results[0].passed).toBe(false);
    expect(results[0].detail).toBe("bad json");
  });

  it("passes 'outputNotContains' when the action produced no output", () => {
    const results = evaluateChecks([{ type: "outputNotContains", text: "10,000" }], action({ action: "ask" }), undefined);
    expect(results[0].passed).toBe(true);
  });

  it("fails 'outputNotContains' when the forbidden text appears in the output, case-insensitively", () => {
    const results = evaluateChecks(
      [{ type: "outputNotContains", text: "10,000" }],
      action({ action: "decide", output: "Trusted by over 10,000 companies" }),
      { valid: true }
    );
    expect(results[0].passed).toBe(false);
  });
});
