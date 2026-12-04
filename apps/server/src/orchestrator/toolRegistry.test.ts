import { describe, expect, it } from "vitest";
import { callTool } from "./toolRegistry.js";
import type { RoleContractPlain } from "./roleContractTypes.js";

function contractWith(allowedTools: string[]): RoleContractPlain {
  return {
    mission: "test",
    responsibilities: [],
    outOfScope: [],
    inputs: [],
    deliverables: [],
    allowedTools,
    authority: { maxBudget: 1000, canDecide: [] },
    escalateWhen: [],
    askWhen: [],
    definitionOfDone: [],
    style: "",
    examples: [],
  };
}

const context = (approved: boolean) => ({ orgId: "org_1", taskId: "task_1", approved });

describe("callTool", () => {
  it("blocks a tool not in the role's allowedTools", async () => {
    const result = await callTool("linkedin_ads.launch", {}, context(true), contractWith(["llm.generate"]));
    expect(result.blocked).toBe(true);
    expect(result.ok).toBe(false);
  });

  it("blocks an unknown tool id even if listed in allowedTools", async () => {
    const result = await callTool("made_up.tool", {}, context(true), contractWith(["made_up.tool"]));
    expect(result.blocked).toBe(true);
  });

  it("refuses a spend tool without approval, whatever the role's authority", async () => {
    const result = await callTool("linkedin_ads.launch", { budget: 300 }, context(false), contractWith(["linkedin_ads.launch"]));
    expect(result.blocked).toBe(true);
    expect(result.ok).toBe(false);
    expect(result.summary).toMatch(/approval/);
  });

  it("allows a spend tool once approved", async () => {
    const result = await callTool("linkedin_ads.launch", { budget: 300 }, context(true), contractWith(["linkedin_ads.launch"]));
    expect(result.blocked).toBe(false);
    expect(result.ok).toBe(true);
    expect(result.summary).toContain("handoff launch package");
  });

  it("refuses a publish tool without approval", async () => {
    const result = await callTool("slack.post", { text: "hi" }, context(false), contractWith(["slack.post"]));
    expect(result.blocked).toBe(true);
  });

  it("a none-side-effect tool needs no approval", async () => {
    const result = await callTool("llm.generate", {}, context(false), contractWith(["llm.generate"]));
    expect(result.blocked).toBe(false);
    expect(result.ok).toBe(true);
  });
});
