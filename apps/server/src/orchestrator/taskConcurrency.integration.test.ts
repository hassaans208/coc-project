import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });
process.env.LLM_MODE = "mock";

const { connectDb } = await import("../db.js");
const { Department, Designation, Recruit, Task, TaskEvent } = await import("../models/index.js");
const { seedOrgDefaults } = await import("../orgSeed.js");
const { resumeFromHuman } = await import("./run.js");
const { TaskConflictError } = await import("./errors.js");

const ORG = "org_itest_concurrency";
const CMO_EMAIL = "cmo-concurrency@example.com";

async function wipeOrg() {
  await Promise.all([
    Department.deleteMany({ orgId: ORG }),
    Designation.deleteMany({ orgId: ORG }),
    Recruit.deleteMany({ orgId: ORG }),
    Task.deleteMany({ orgId: ORG }),
    TaskEvent.deleteMany({ orgId: ORG }),
  ]);
}

beforeAll(async () => {
  await connectDb();
  await wipeOrg();
  await seedOrgDefaults(ORG, CMO_EMAIL);
});

afterAll(async () => {
  await wipeOrg();
  await mongoose.disconnect();
});

beforeEach(async () => {
  await Task.deleteMany({ orgId: ORG });
  await TaskEvent.deleteMany({ orgId: ORG });
});

describe("resumeFromHuman: concurrent decisions on the same task", () => {
  it("two concurrent approve calls: exactly one succeeds, the other gets a TaskConflictError", async () => {
    const cmo = await Recruit.findOne({ orgId: ORG, email: CMO_EMAIL });
    const task = await Task.create({
      orgId: ORG,
      title: "Spend approval test",
      description: "test",
      status: "AWAITING_HUMAN",
      currentAssignee: cmo!._id,
      createdBy: cmo!._id,
      hops: 0,
      payload: { category: "budget_approval", estimatedBudget: 500, approved: false },
    });

    // Both loads happen before either save — the actual race two concurrent
    // HTTP requests would hit, reproduced deterministically via Promise.allSettled
    // rather than real wall-clock timing.
    const [first, second] = await Promise.allSettled([
      resumeFromHuman(ORG, task._id.toString(), { type: "APPROVE", reasoning: "Approved by A" }),
      resumeFromHuman(ORG, task._id.toString(), { type: "APPROVE", reasoning: "Approved by B" }),
    ]);

    const outcomes = [first, second];
    const fulfilled = outcomes.filter((o) => o.status === "fulfilled");
    const rejected = outcomes.filter((o) => o.status === "rejected");

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(TaskConflictError);

    const finalTask = await Task.findOne({ _id: task._id, orgId: ORG });
    expect(finalTask!.status).toBe("DONE");

    // Only the winner's APPROVED event — the loser's save() never happened,
    // so there's nothing for logEvent's own idempotency to even dedupe here.
    const approvedEvents = await TaskEvent.find({ orgId: ORG, task: task._id, action: "APPROVED" });
    expect(approvedEvents).toHaveLength(1);
  });

  it("two concurrent reject calls on the same task: exactly one succeeds", async () => {
    const cmo = await Recruit.findOne({ orgId: ORG, email: CMO_EMAIL });
    const task = await Task.create({
      orgId: ORG,
      title: "Reject race test",
      description: "test",
      status: "AWAITING_HUMAN",
      currentAssignee: cmo!._id,
      createdBy: cmo!._id,
      hops: 0,
      payload: { category: "budget_approval", estimatedBudget: 500, approved: false },
    });

    const results = await Promise.allSettled([
      resumeFromHuman(ORG, task._id.toString(), { type: "REJECT", reasoning: "No" }),
      resumeFromHuman(ORG, task._id.toString(), { type: "REJECT", reasoning: "Also no" }),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejectedOutcome = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(rejectedOutcome.reason).toBeInstanceOf(TaskConflictError);

    const finalTask = await Task.findOne({ _id: task._id, orgId: ORG });
    expect(finalTask!.status).toBe("REJECTED");
  });
});
