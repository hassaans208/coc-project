import { describe, expect, it } from "vitest";
import { isToolAllowed } from "./tools.js";
import type { RoleContractPlain } from "./roleContractTypes.js";

const contract: RoleContractPlain = {
  mission: "test",
  responsibilities: [],
  outOfScope: [],
  inputs: [],
  deliverables: [],
  allowedTools: ["llm.generate"],
  authority: { maxBudget: 0, canDecide: [] },
  escalateWhen: [],
  askWhen: [],
  definitionOfDone: [],
  style: "",
  examples: [],
};

describe("isToolAllowed", () => {
  it("allows a tool listed in the contract", () => {
    expect(isToolAllowed(contract, "llm.generate")).toBe(true);
  });

  it("blocks a tool not listed in the contract", () => {
    expect(isToolAllowed(contract, "slack.post")).toBe(false);
  });
});
