import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });

// A scripted fake LLM provider keyed by *which step* is being acted on
// (its title, set by createSubtasksForPlaybook as "<playbook name>: <step
// title>"), not a strict in-order queue — independent steps (ad copy,
// creative brief, targeting plan) can dispatch in the same advancePlaybook
// pass, in whatever order Task.find() happens to return them, so an
// order-sensitive queue would be flaky here.
const { scriptedActByStepTitle, classifyResult, setClassifyResult } = vi.hoisted(() => {
  const script = new Map<string, unknown>();
  let classify: unknown = { category: "campaign", department: "Marketing", estimatedBudget: 300, urgency: "LOW", summary: "test" };
  return {
    scriptedActByStepTitle: script,
    classifyResult: () => classify,
    setClassifyResult: (next: unknown) => {
      classify = next;
    },
  };
});

vi.mock("../llm/index.js", () => ({
  getLlmProvider: () => ({
    classify: async () => classifyResult(),
    act: async (input: { task: { title: string } }) => {
      for (const [titleFragment, response] of scriptedActByStepTitle) {
        if (input.task.title.includes(titleFragment)) return response;
      }
      throw new Error(`Test error: no scripted act() response for step "${input.task.title}"`);
    },
  }),
}));

const { connectDb } = await import("../db.js");
const { Department, Designation, Playbook, Recruit, RoleContract, Task, TaskEvent } = await import("../models/index.js");
const { seedOrgDefaults } = await import("../orgSeed.js");
const { createTask, resumeFromHuman } = await import("./run.js");

const ORG = "org_itest_playbook";
const CMO_EMAIL = "cmo-playbook@example.com";

async function wipeOrg() {
  // Playbook especially: matchPlaybook() matches any playbook doc for the
  // org by triggerCategories, not by designation id, so a stale Playbook
  // doc left over from a previous seed (e.g. if Department got wiped here
  // but Playbook didn't) would be matched and dispatch steps against
  // designation ids that no longer exist in the freshly reseeded org.
  await Promise.all([
    Department.deleteMany({ orgId: ORG }),
    Designation.deleteMany({ orgId: ORG }),
    Recruit.deleteMany({ orgId: ORG }),
    RoleContract.deleteMany({ orgId: ORG }),
    Playbook.deleteMany({ orgId: ORG }),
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
  scriptedActByStepTitle.clear();
  await Task.deleteMany({ orgId: ORG });
  await TaskEvent.deleteMany({ orgId: ORG });
});

function decide(output: string) {
  return { action: "decide", reasoning: `producing: ${output.slice(0, 30)}`, output };
}

describe("playbook: paid social campaign", () => {
  it("completes all steps end to end when the brief has everything it needs", async () => {
    setClassifyResult({ category: "campaign", department: "Marketing", estimatedBudget: 300, urgency: "LOW", summary: "test" });
    scriptedActByStepTitle.set("Brief", decide("Goal: leads. Audience: HR managers in UAE. Budget: $300. Duration: 2 weeks. Channel: LinkedIn. KPI: leads."));
    scriptedActByStepTitle.set("Ad copy", decide("3 ad variants ready"));
    scriptedActByStepTitle.set("Creative brief", decide("Warm earth tones, candid photography"));
    scriptedActByStepTitle.set("Targeting and budget plan", decide("$21/day on LinkedIn, ~15k-25k reach"));
    scriptedActByStepTitle.set("Launch", decide("Launch package assembled for LinkedIn Campaign Manager"));
    scriptedActByStepTitle.set("Report", decide("Campaign package complete and ready to launch"));

    const cmo = await Recruit.findOne({ orgId: ORG, email: CMO_EMAIL });
    const parentTask = await createTask({
      orgId: ORG,
      title: "Run a $300 campaign on LinkedIn",
      description: "Run a $300 campaign on LinkedIn targeting HR managers in UAE",
      createdBy: cmo!._id.toString(),
    });

    expect(parentTask.playbookId).toBeDefined();
    expect(parentTask.playbookId).not.toBeNull();

    const subtasksAfterCreate = await Task.find({ orgId: ORG, parentTask: parentTask._id });
    expect(subtasksAfterCreate).toHaveLength(7);

    // The approval step requires a human and doesn't get an act() call — it's
    // a deterministic code gate, so the run pauses here until a human acts.
    const approvalSubtask = await Task.findOne({ orgId: ORG, parentTask: parentTask._id, playbookStepId: "approval" });
    expect(approvalSubtask!.status).toBe("AWAITING_HUMAN");

    const cmoAfterEscalation = await Recruit.findOne({ _id: approvalSubtask!.currentAssignee, orgId: ORG });
    expect(cmoAfterEscalation!.type).toBe("HUMAN");

    await resumeFromHuman(ORG, approvalSubtask!._id.toString(), { type: "APPROVE", reasoning: "Looks good, approved." });

    const finalParent = await Task.findOne({ _id: parentTask._id, orgId: ORG });
    expect(finalParent!.status).toBe("DONE");
    expect((finalParent!.payload as { output: string }).output).toContain("Launch package assembled");
    expect((finalParent!.payload as { output: string }).output).toContain("Campaign package complete");

    const allSubtasks = await Task.find({ orgId: ORG, parentTask: parentTask._id });
    expect(allSubtasks.every((t) => t.status === "DONE")).toBe(true);
  });

  it("stops at the brief step and asks the requester when budget/audience is missing", async () => {
    setClassifyResult({ category: "campaign", department: "Marketing", estimatedBudget: 0, urgency: "LOW", summary: "test" });
    scriptedActByStepTitle.set("Brief", { action: "ask", reasoning: "need more info", question: "What's the budget and target audience?" });

    const cmo = await Recruit.findOne({ orgId: ORG, email: CMO_EMAIL });
    const parentTask = await createTask({
      orgId: ORG,
      title: "Run a LinkedIn campaign",
      description: "Run a LinkedIn campaign",
      createdBy: cmo!._id.toString(),
    });

    const briefSubtask = await Task.findOne({ orgId: ORG, parentTask: parentTask._id, playbookStepId: "brief" });
    expect(briefSubtask!.status).toBe("AWAITING_HUMAN");
    expect((briefSubtask!.payload as { awaitingQuestion?: string }).awaitingQuestion).toBe("What's the budget and target audience?");

    // No other step should have dispatched — they all depend (directly or
    // transitively) on the brief, which isn't DONE yet.
    const others = await Task.find({ orgId: ORG, parentTask: parentTask._id, playbookStepId: { $ne: "brief" } });
    expect(others.every((t) => t.status === "PENDING")).toBe(true);

    scriptedActByStepTitle.set("Brief", decide("Goal: leads. Audience: HR managers. Budget: $500. Channel: LinkedIn."));
    scriptedActByStepTitle.set("Ad copy", decide("3 ad variants ready"));
    scriptedActByStepTitle.set("Creative brief", decide("Warm earth tones"));
    scriptedActByStepTitle.set("Targeting and budget plan", decide("$21/day on LinkedIn"));
    await resumeFromHuman(ORG, briefSubtask!._id.toString(), { type: "ANSWER", reasoning: "HR managers, $500, LinkedIn" });

    const briefAfterAnswer = await Task.findOne({ _id: briefSubtask!._id, orgId: ORG });
    expect(briefAfterAnswer!.status).toBe("DONE");

    // Answering the brief should have unblocked the three steps that depend on it.
    const dependentsAfter = await Task.find({ orgId: ORG, parentTask: parentTask._id, dependsOnStepIds: "brief" });
    expect(dependentsAfter.every((t) => t.status !== "PENDING")).toBe(true);
  });

  it("rejects the whole run when a human rejects the approval step", async () => {
    setClassifyResult({ category: "campaign", department: "Marketing", estimatedBudget: 300, urgency: "LOW", summary: "test" });
    scriptedActByStepTitle.set("Brief", decide("Goal: leads. Audience: HR managers. Budget: $300. Channel: LinkedIn."));
    scriptedActByStepTitle.set("Ad copy", decide("3 ad variants ready"));
    scriptedActByStepTitle.set("Creative brief", decide("Warm earth tones"));
    scriptedActByStepTitle.set("Targeting and budget plan", decide("$21/day on LinkedIn"));

    const cmo = await Recruit.findOne({ orgId: ORG, email: CMO_EMAIL });
    const parentTask = await createTask({
      orgId: ORG,
      title: "Run a $300 campaign on LinkedIn",
      description: "Run a $300 campaign on LinkedIn targeting HR managers",
      createdBy: cmo!._id.toString(),
    });

    const approvalSubtask = await Task.findOne({ orgId: ORG, parentTask: parentTask._id, playbookStepId: "approval" });
    expect(approvalSubtask!.status).toBe("AWAITING_HUMAN");

    await resumeFromHuman(ORG, approvalSubtask!._id.toString(), { type: "REJECT", reasoning: "Budget too high for this quarter." });

    const finalParent = await Task.findOne({ _id: parentTask._id, orgId: ORG });
    expect(finalParent!.status).toBe("REJECTED");

    const launchSubtask = await Task.findOne({ orgId: ORG, parentTask: parentTask._id, playbookStepId: "launch" });
    expect(launchSubtask!.status).toBe("PENDING");
  });
});
