import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mongoose, { Types } from "mongoose";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });
process.env.LLM_MODE = "mock";
process.env.STUCK_TASK_MINUTES = "1";

const { connectDb } = await import("../db.js");
const { Department, Designation, Recruit, Task, TaskEvent } = await import("../models/index.js");
const { seedOrgDefaults } = await import("../orgSeed.js");
const { sweepStuckTasks } = await import("./stuckTaskSweeper.js");

const ORG = "org_itest_sweep";
const CMO_EMAIL = "cmo-sweep@example.com";
const TEN_MINUTES_AGO = new Date(Date.now() - 10 * 60_000);

async function wipeOrg() {
  await Promise.all([
    Department.deleteMany({ orgId: ORG }),
    Designation.deleteMany({ orgId: ORG }),
    Recruit.deleteMany({ orgId: ORG }),
    Task.deleteMany({ orgId: ORG }),
    TaskEvent.deleteMany({ orgId: ORG }),
  ]);
}

/** Backdates updatedAt via the raw driver — a .save() would just reset it to now via Mongoose's own timestamps middleware. */
async function backdateUpdatedAt(taskId: Types.ObjectId, date: Date) {
  await Task.collection.updateOne({ _id: taskId }, { $set: { updatedAt: date } });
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

describe("sweepStuckTasks", () => {
  it("escalates a stuck task assigned to an agent to the top of the chain of command", async () => {
    const writer = await Recruit.findOne({ orgId: ORG, name: "Content Writer Agent" });
    const task = await Task.create({
      orgId: ORG,
      title: "Stuck agent task",
      description: "test",
      status: "IN_PROGRESS",
      currentAssignee: writer!._id,
      createdBy: writer!._id,
      hops: 0,
      payload: { category: "content_draft", estimatedBudget: 0, approved: true },
    });
    await backdateUpdatedAt(task._id, TEN_MINUTES_AGO);

    await sweepStuckTasks();

    const after = await Task.findOne({ _id: task._id, orgId: ORG });
    expect(after!.status).toBe("ESCALATED");
    expect(after!.currentAssignee?.toString()).not.toBe(writer!._id.toString());

    const events = await TaskEvent.find({ orgId: ORG, task: task._id, action: "ESCALATED" });
    expect(events).toHaveLength(1);
    expect(events[0].reasoning).toMatch(/Stuck-task sweep/);
  });

  it("flags (without escalating) a stuck task with no agent assignee", async () => {
    const writer = await Recruit.findOne({ orgId: ORG, name: "Content Writer Agent" });
    const task = await Task.create({
      orgId: ORG,
      title: "Stuck task, no clean escalation path",
      description: "test",
      status: "IN_PROGRESS",
      currentAssignee: null,
      createdBy: writer!._id,
      hops: 0,
    });
    await backdateUpdatedAt(task._id, TEN_MINUTES_AGO);

    await sweepStuckTasks();

    const after = await Task.findOne({ _id: task._id, orgId: ORG });
    expect(after!.status).toBe("IN_PROGRESS");

    const events = await TaskEvent.find({ orgId: ORG, task: task._id, action: "FLAGGED" });
    expect(events).toHaveLength(1);
    expect(events[0].reasoning).toMatch(/Stuck-task sweep/);
  });

  it("leaves a recently-updated IN_PROGRESS task alone", async () => {
    const writer = await Recruit.findOne({ orgId: ORG, name: "Content Writer Agent" });
    const task = await Task.create({
      orgId: ORG,
      title: "Not actually stuck",
      description: "test",
      status: "IN_PROGRESS",
      currentAssignee: writer!._id,
      createdBy: writer!._id,
      hops: 0,
      payload: { category: "content_draft", estimatedBudget: 0, approved: true },
    });

    await sweepStuckTasks();

    const after = await Task.findOne({ _id: task._id, orgId: ORG });
    expect(after!.status).toBe("IN_PROGRESS");
    const events = await TaskEvent.find({ orgId: ORG, task: task._id });
    expect(events).toHaveLength(0);
  });

  it("re-sweeping an already-escalated task is a no-op (idempotent)", async () => {
    const writer = await Recruit.findOne({ orgId: ORG, name: "Content Writer Agent" });
    const task = await Task.create({
      orgId: ORG,
      title: "Stuck agent task, swept twice",
      description: "test",
      status: "IN_PROGRESS",
      currentAssignee: writer!._id,
      createdBy: writer!._id,
      hops: 0,
      payload: { category: "content_draft", estimatedBudget: 0, approved: true },
    });
    await backdateUpdatedAt(task._id, TEN_MINUTES_AGO);

    await sweepStuckTasks();
    await sweepStuckTasks();

    const events = await TaskEvent.find({ orgId: ORG, task: task._id, action: "ESCALATED" });
    expect(events).toHaveLength(1);
  });
});
