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
const { createTask, resumeFromHuman } = await import("./run.js");
const { getVisibleTaskIdsForRecruit } = await import("./visibility.js");

const ORG_A = "org_itest_a";
const ORG_B = "org_itest_b";

async function wipeTestOrgs() {
  for (const orgId of [ORG_A, ORG_B]) {
    await Promise.all([
      Department.deleteMany({ orgId }),
      Designation.deleteMany({ orgId }),
      Recruit.deleteMany({ orgId }),
      Task.deleteMany({ orgId }),
      TaskEvent.deleteMany({ orgId }),
    ]);
  }
}

beforeAll(async () => {
  await connectDb();
  await wipeTestOrgs();
  await seedOrgDefaults(ORG_A, "cmo-a@example.com");
  await seedOrgDefaults(ORG_B, "cmo-b@example.com");
});

afterAll(async () => {
  await wipeTestOrgs();
  await mongoose.disconnect();
});

describe("multi-tenant isolation", () => {
  it("never leaks org B's recruits into an org A query", async () => {
    const orgARecruits = await Recruit.find({ orgId: ORG_A });
    const orgBRecruits = await Recruit.find({ orgId: ORG_B });

    expect(orgARecruits.length).toBeGreaterThan(0);
    expect(orgBRecruits.length).toBeGreaterThan(0);
    expect(orgARecruits.every((r) => r.orgId === ORG_A)).toBe(true);
    expect(orgBRecruits.every((r) => r.orgId === ORG_B)).toBe(true);
  });

  it("creates tasks scoped to the org that created them", async () => {
    const cmoA = await Recruit.findOne({ orgId: ORG_A, email: "cmo-a@example.com" });
    const taskA = await createTask({
      orgId: ORG_A,
      title: "Org A task",
      description: "Write a tagline",
      createdBy: cmoA!._id.toString(),
    });

    const cmoB = await Recruit.findOne({ orgId: ORG_B, email: "cmo-b@example.com" });
    const taskB = await createTask({
      orgId: ORG_B,
      title: "Org B task",
      description: "Write a tagline",
      createdBy: cmoB!._id.toString(),
    });

    const orgATasks = await Task.find({ orgId: ORG_A });
    const orgBTasks = await Task.find({ orgId: ORG_B });

    expect(orgATasks.map((t) => t._id.toString())).toContain(taskA._id.toString());
    expect(orgATasks.map((t) => t._id.toString())).not.toContain(taskB._id.toString());
    expect(orgBTasks.map((t) => t._id.toString())).toContain(taskB._id.toString());
    expect(orgBTasks.map((t) => t._id.toString())).not.toContain(taskA._id.toString());
  });

  it("refuses to resume a task across orgs by id — the exact vulnerability an unscoped findById would allow", async () => {
    const cmoB = await Recruit.findOne({ orgId: ORG_B, email: "cmo-b@example.com" });
    const taskB = await createTask({
      orgId: ORG_B,
      title: "Org B cross-tenant probe",
      description: "Should never be approvable from org A",
      createdBy: cmoB!._id.toString(),
    });

    await expect(
      resumeFromHuman(ORG_A, taskB._id.toString(), { type: "APPROVE", reasoning: "attempting cross-tenant approval" })
    ).rejects.toThrow("Task not found");
  });

  it("never leaks org B's events into an org A TaskEvent query", async () => {
    const orgAEvents = await TaskEvent.find({ orgId: ORG_A });
    const orgBEvents = await TaskEvent.find({ orgId: ORG_B });

    expect(orgAEvents.every((e) => e.orgId === ORG_A)).toBe(true);
    expect(orgBEvents.every((e) => e.orgId === ORG_B)).toBe(true);
  });
});

describe("within-org event visibility", () => {
  beforeEach(async () => {
    await Task.deleteMany({ orgId: ORG_A });
    await TaskEvent.deleteMany({ orgId: ORG_A });
  });

  it("a member only sees tasks they created, are assigned to, or participated in — not an unrelated colleague's task", async () => {
    const cmoA = await Recruit.findOne({ orgId: ORG_A, email: "cmo-a@example.com" });
    const writerA = await Recruit.findOne({ orgId: ORG_A, name: "Content Writer Agent" });

    // A task the CMO creates and a content-writer-category request routes to
    // the writer directly in mock mode (no budget involved).
    const task = await createTask({
      orgId: ORG_A,
      title: "Write a tagline",
      description: "Write a tagline for our product",
      createdBy: cmoA!._id.toString(),
    });

    const cmoVisible = await getVisibleTaskIdsForRecruit(ORG_A, cmoA!._id.toString());
    expect(cmoVisible).toContain(task._id.toString());

    const writerVisible = await getVisibleTaskIdsForRecruit(ORG_A, writerA!._id.toString());
    // The writer is routed this task in mock mode, so it should appear for
    // them too (they're the assignee, which is exactly what "assigned to"
    // means in the visibility rule).
    expect(writerVisible).toContain(task._id.toString());

    // A second, uninvolved recruit (the Designer) should see neither this
    // task nor appear anywhere in its event trail.
    const designerA = await Recruit.findOne({ orgId: ORG_A, name: "Designer Agent" });
    const designerVisible = await getVisibleTaskIdsForRecruit(ORG_A, designerA!._id.toString());
    expect(designerVisible).not.toContain(task._id.toString());
  });
});
