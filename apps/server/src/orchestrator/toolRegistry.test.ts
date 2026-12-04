import { afterAll, beforeAll, describe, expect, it } from "vitest";
import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mongoose, { Types } from "mongoose";
import type { RoleContractPlain } from "./roleContractTypes.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });

const { connectDb } = await import("../db.js");
const { ToolCallResult } = await import("../models/index.js");
const { callTool } = await import("./toolRegistry.js");

const ORG = "org_itest_toolregistry";

beforeAll(async () => {
  await connectDb();
});

afterAll(async () => {
  await ToolCallResult.deleteMany({ orgId: ORG });
  await mongoose.disconnect();
});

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

// A fresh taskId per call avoids idempotency-key collisions across tests —
// callTool's own idempotency (tested separately below) is keyed on
// {orgId, task, toolId}, and a real ObjectId shape is needed since
// ToolCallResult.task casts it as one.
const context = (approved: boolean) => ({ orgId: ORG, taskId: new Types.ObjectId().toString(), approved });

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

  it("a retried spend call reads the stored result instead of running the handler again", async () => {
    const ctx = context(true);
    const contract = contractWith(["linkedin_ads.launch"]);

    const first = await callTool("linkedin_ads.launch", { budget: 300 }, ctx, contract);
    expect(first.blocked).toBe(false);
    expect(first.ok).toBe(true);

    const stored = await ToolCallResult.findOne({ orgId: ctx.orgId, task: ctx.taskId, toolId: "linkedin_ads.launch" });
    expect(stored).not.toBeNull();

    // Same (orgId, taskId, toolId) again — simulates a job retried after a
    // crash where the handler actually already ran.
    const second = await callTool("linkedin_ads.launch", { budget: 300 }, ctx, contract);
    expect(second).toEqual(first);

    const afterSecond = await ToolCallResult.countDocuments({ orgId: ctx.orgId, task: ctx.taskId, toolId: "linkedin_ads.launch" });
    expect(afterSecond).toBe(1);
  });
});
