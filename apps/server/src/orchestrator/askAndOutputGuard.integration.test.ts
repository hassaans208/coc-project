import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });

// A scripted fake LLM provider: each test pushes the act() responses it
// wants returned, in order, and classify() always routes to content_draft
// (Content Writer, who has a real deliverable schema from Phase 2a) so
// these tests can exercise the output guard and the ask/answer loop
// without needing real network calls or the real mock heuristics.
const { actScript, pushActResponse } = vi.hoisted(() => {
  const script: unknown[] = [];
  return {
    actScript: script,
    pushActResponse: (response: unknown) => script.push(response),
  };
});

vi.mock("../llm/index.js", () => ({
  getLlmProvider: () => ({
    classify: async () => ({
      category: "content_draft",
      department: "Marketing",
      estimatedBudget: 0,
      urgency: "LOW",
      summary: "test task",
    }),
    act: async () => {
      if (actScript.length === 0) throw new Error("Test error: no more scripted act() responses");
      return actScript.shift();
    },
  }),
}));

const { connectDb } = await import("../db.js");
const { Department, Designation, Recruit, Task, TaskEvent } = await import("../models/index.js");
const { seedOrgDefaults } = await import("../orgSeed.js");
const { createTask, resumeFromHuman } = await import("./run.js");

const ORG = "org_itest_askguard";
const CMO_EMAIL = "cmo-askguard@example.com";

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
  actScript.length = 0;
  await Task.deleteMany({ orgId: ORG });
  await TaskEvent.deleteMany({ orgId: ORG });
});

const validOutput = JSON.stringify({
  variants: [{ angle: "benefit", headline: "h", body: "b", cta: "Go" }],
  needsConfirmation: [],
});

describe("output guard: retry then escalate", () => {
  it("escalates to the parent when both the original and the retried output are invalid", async () => {
    pushActResponse({ action: "decide", reasoning: "first attempt", output: "not json at all" });
    pushActResponse({ action: "decide", reasoning: "second attempt", output: "still not json" });
    // The chain doesn't stop at the forced escalation — Marketing Manager
    // (now the assignee) still gets a hop. Script enough for it to reach the
    // human CMO so the chain terminates cleanly rather than throwing past
    // the end of the script.
    pushActResponse({ action: "escalate", reasoning: "passing this up to the CMO" });

    const cmo = await Recruit.findOne({ orgId: ORG, email: CMO_EMAIL });
    const writer = await Recruit.findOne({ orgId: ORG, name: "Content Writer Agent" });
    const manager = await Recruit.findOne({ orgId: ORG, name: "Marketing Manager Agent" });
    const task = await createTask({ orgId: ORG, title: "Write ad copy", description: "promote our product", createdBy: cmo!._id.toString() });

    const events = await TaskEvent.find({ orgId: ORG, task: task._id }).sort({ createdAt: 1 });

    // The specific thing this test verifies: the output guard forced an
    // escalation from the Content Writer to the Marketing Manager after
    // both attempts were invalid — regardless of what happens afterward.
    const forcedEscalation = events.find((e) => e.action === "ESCALATED" && e.from?.toString() === writer!._id.toString());
    expect(forcedEscalation).toBeDefined();
    expect(forcedEscalation!.reasoning).toMatch(/Invalid output after one retry/);
    expect(forcedEscalation!.to?.toString()).toBe(manager!._id.toString());

    // And the chain did continue onward rather than getting stuck.
    expect(events.some((e) => e.action === "ESCALATED" && e.from?.toString() === manager!._id.toString())).toBe(true);
  });

  it("succeeds without escalating when the retry produces valid output", async () => {
    pushActResponse({ action: "decide", reasoning: "first attempt", output: "not json at all" });
    pushActResponse({ action: "decide", reasoning: "second attempt, fixed", output: validOutput });

    const cmo = await Recruit.findOne({ orgId: ORG, email: CMO_EMAIL });
    const task = await createTask({ orgId: ORG, title: "Write ad copy", description: "promote our product", createdBy: cmo!._id.toString() });

    const events = await TaskEvent.find({ orgId: ORG, task: task._id }).sort({ createdAt: 1 });
    expect(events.map((e) => e.action)).not.toContain("ESCALATED");
    expect(events.at(-1)!.action).toBe("DECIDED");

    const refreshed = await Task.findOne({ _id: task._id, orgId: ORG });
    expect(refreshed!.status).toBe("DONE");
    expect(JSON.parse((refreshed!.payload as { output: string }).output)).toEqual(JSON.parse(validOutput));
  });

  it("does not retry at all when the first attempt is already valid", async () => {
    pushActResponse({ action: "decide", reasoning: "first attempt, already valid", output: validOutput });

    const cmo = await Recruit.findOne({ orgId: ORG, email: CMO_EMAIL });
    await createTask({ orgId: ORG, title: "Write ad copy", description: "promote our product", createdBy: cmo!._id.toString() });

    // If a retry had been (wrongly) triggered, the script would be empty
    // and the next act() call would throw "no more scripted responses" —
    // createTask would have thrown too. Reaching here means no retry fired.
    expect(actScript.length).toBe(0);
  });
});

describe("ask/answer round trip", () => {
  it("routes back to the requester with the question, then resumes the same agent after an answer", async () => {
    pushActResponse({ action: "ask", reasoning: "need audience", question: "Who is the target audience?" });
    pushActResponse({ action: "decide", reasoning: "now I have what I need", output: validOutput });

    const cmo = await Recruit.findOne({ orgId: ORG, email: CMO_EMAIL });
    const writer = await Recruit.findOne({ orgId: ORG, name: "Content Writer Agent" });

    const task = await createTask({ orgId: ORG, title: "Write ad copy", description: "promote our product", createdBy: cmo!._id.toString() });

    expect(task.status).toBe("AWAITING_HUMAN");
    expect((task.payload as { awaitingQuestion?: string }).awaitingQuestion).toBe("Who is the target audience?");
    expect(task.currentAssignee?.toString()).toBe(cmo!._id.toString());

    const askedEvent = await TaskEvent.findOne({ orgId: ORG, task: task._id, action: "ASKED" });
    expect(askedEvent?.from?.toString()).toBe(writer!._id.toString());
    expect(askedEvent?.to?.toString()).toBe(cmo!._id.toString());

    const resumed = await resumeFromHuman(ORG, task._id.toString(), { type: "ANSWER", reasoning: "HR managers in the UAE" });

    expect(resumed.status).toBe("DONE");
    expect(resumed.description).toContain("HR managers in the UAE");
    expect((resumed.payload as { awaitingQuestion?: string }).awaitingQuestion).toBeUndefined();

    const answeredEvent = await TaskEvent.findOne({ orgId: ORG, task: task._id, action: "ANSWERED" });
    expect(answeredEvent?.from?.toString()).toBe(cmo!._id.toString());
    expect(answeredEvent?.to?.toString()).toBe(writer!._id.toString());
  });
});
