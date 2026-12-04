import type { HydratedDocument } from "mongoose";
import { getLlmProvider } from "../llm/index.js";
import { Playbook, Recruit, Task, TaskEvent } from "../models/index.js";
import type { PlaybookDoc, PlaybookStepDoc } from "../models/Playbook.js";
import type { TaskDoc } from "../models/Task.js";
import { toPlainRecruit } from "./converters.js";
import { compileSystemPrompt } from "./compileSystemPrompt.js";
import { getDefaultEmitter, type OrchestratorEmitter } from "./emitter.js";
import { findRecruitForDesignation, loadAllDesignations, logEvent } from "./run.js";
import type { HumanDecisionInput } from "./run.js";
import { getActiveContract } from "./roleContracts.js";
import { callTool } from "./toolRegistry.js";
import type { DesignationPlain, RecruitPlain } from "./types.js";
import { getQueue } from "./queue.js";
import { setStatus } from "./taskTransitions.js";

/** A playbook step's own payload shape — distinct from a single task's TaskPayload (no category/budget/classification). */
interface StepPayload {
  output?: string;
  awaitingQuestion?: string;
}

function getStepPayload(task: HydratedDocument<TaskDoc>): StepPayload {
  return (task.payload as StepPayload | undefined) ?? {};
}

/** Deterministic, code-level match — the classify() LLM call already picked a category; no second LLM call needed to pick a playbook. */
export async function matchPlaybook(orgId: string, category: string): Promise<HydratedDocument<PlaybookDoc> | null> {
  return Playbook.findOne({ orgId, triggerCategories: category });
}

/** Creates one subtask per playbook step (all PENDING) and kicks off dispatch of whichever have no dependencies. */
export async function createSubtasksForPlaybook(
  parentTask: HydratedDocument<TaskDoc>,
  playbook: HydratedDocument<PlaybookDoc>,
  emitter: OrchestratorEmitter
): Promise<void> {
  const orgId = parentTask.orgId;

  // A retried classify job (the worker crashed after this ran once but
  // before the job was acked) must not create a second set of subtasks —
  // confirmed live: without this check, a worker killed mid-insert and
  // restarted produces duplicate Task documents per step, since Task.create
  // below has no idempotency key the way logEvent's TaskEvent upsert does.
  const alreadyCreated = await Task.exists({ orgId, parentTask: parentTask._id });
  if (alreadyCreated) {
    await getQueue().enqueuePlaybookAdvance(orgId, parentTask._id.toString());
    return;
  }

  parentTask.playbookId = playbook._id;
  await parentTask.save();
  await emitter.taskUpdated(parentTask);

  const subtasks = await Task.create(
    playbook.steps.map((step) => ({
      orgId,
      title: `${playbook.name}: ${step.title}`,
      // Always includes the original request, not just the step's generic
      // deliverable label — a step with no dependencies (e.g. "brief") is
      // otherwise given no way to know what was actually asked for. Any
      // dependency outputs get appended later, at dispatch time, once they
      // actually exist (see dispatchPlaybookStep).
      description: `Original request: "${parentTask.title}" — ${parentTask.description}\n\nYour task: ${step.deliverable}`,
      status: "PENDING",
      currentAssignee: null,
      createdBy: parentTask.createdBy,
      hops: 0,
      playbookId: playbook._id,
      parentTask: parentTask._id,
      playbookStepId: step.id,
      dependsOnStepIds: step.dependsOn,
    })),
    { ordered: true }
  );

  for (const subtask of subtasks) {
    await emitter.taskUpdated(subtask);
  }
  await logEvent(orgId, parentTask, "CREATED", null, null, `Started playbook "${playbook.name}" with ${subtasks.length} steps`, emitter);

  await getQueue().enqueuePlaybookAdvance(orgId, parentTask._id.toString());
}

/** Walks up from a designation (inclusive) to the first one staffed by a human recruit — spend/approval steps always need a human, whatever an agent's authority. */
async function findFirstHumanApprover(
  orgId: string,
  startDesignationId: string,
  allDesignations: DesignationPlain[]
): Promise<HydratedDocument<import("../models/Recruit.js").RecruitDoc> | null> {
  let current = allDesignations.find((d) => d.id === startDesignationId) ?? null;
  while (current) {
    const recruit = await findRecruitForDesignation(orgId, current.id);
    if (recruit?.type === "HUMAN") return recruit;
    current = current.parentId ? (allDesignations.find((d) => d.id === current!.parentId) ?? null) : null;
  }
  return null;
}

async function dispatchPlaybookStep(
  parentTask: HydratedDocument<TaskDoc>,
  subtask: HydratedDocument<TaskDoc>,
  step: PlaybookStepDoc,
  byStepId: Map<string, HydratedDocument<TaskDoc>>,
  emitter: OrchestratorEmitter
): Promise<void> {
  const orgId = parentTask.orgId;

  // Dependency outputs only exist now, at dispatch time (not when the
  // subtask was created, before any dependency had run) — append them here
  // so the step's agent actually sees what the steps it depends on produced,
  // per "each step's output is stored and passed as input to dependent
  // steps." Appending rather than templating from scratch preserves any
  // earlier Q&A already folded into the description by an ANSWER resume.
  const dependencyContext = step.dependsOn
    .map((depId) => {
      const dep = byStepId.get(depId);
      const output = (dep?.payload as { output?: string } | undefined)?.output;
      return output ? `Completed step "${dep!.title}":\n${output}` : null;
    })
    .filter((line): line is string => line !== null);
  if (dependencyContext.length > 0) {
    subtask.description = `${subtask.description}\n\n${dependencyContext.join("\n\n")}`;
    await subtask.save();
  }

  if (step.requiresApproval) {
    const allDesignations = await loadAllDesignations(orgId);
    const ownerRecruit = await findRecruitForDesignation(orgId, step.ownerDesignation.toString());
    const approver =
      ownerRecruit?.type === "HUMAN" ? ownerRecruit : await findFirstHumanApprover(orgId, step.ownerDesignation.toString(), allDesignations);

    if (!approver) {
      setStatus(subtask, "REJECTED");
      await subtask.save();
      await emitter.taskUpdated(subtask);
      await logEvent(orgId, subtask, "REJECTED", null, null, "No human recruit exists to give final spend approval", emitter);
      return;
    }

    subtask.currentAssignee = approver._id;
    setStatus(subtask, "AWAITING_HUMAN");
    await subtask.save();
    await emitter.taskUpdated(subtask);
    await logEvent(
      orgId,
      subtask,
      "ESCALATED",
      ownerRecruit?._id.toString() ?? null,
      approver._id.toString(),
      "Needs human approval before anything is spent",
      emitter
    );
    return;
  }

  const recruit = await findRecruitForDesignation(orgId, step.ownerDesignation.toString());
  if (!recruit) {
    setStatus(subtask, "REJECTED");
    await subtask.save();
    await emitter.taskUpdated(subtask);
    await logEvent(orgId, subtask, "REJECTED", null, null, "No recruit fills this step's owner designation", emitter);
    return;
  }

  subtask.currentAssignee = recruit._id;
  setStatus(subtask, recruit.type === "HUMAN" ? "AWAITING_HUMAN" : "IN_PROGRESS");
  await subtask.save();
  await emitter.taskUpdated(subtask);
  await logEvent(orgId, subtask, "ROUTED", null, recruit._id.toString(), step.deliverable, emitter);

  if (recruit.type === "AGENT") {
    await runPlaybookStepAgent(subtask, toPlainRecruit(recruit), step, emitter);
  }
}

/**
 * One-shot agent call for a playbook step — simpler than advanceAgentChain:
 * these are draft/deliverable roles within their own narrow authority, not
 * budget decisions, so there's no escalate/delegate branching to validate.
 * "ask" still routes back to the requester exactly like a single task would.
 */
export async function runPlaybookStepAgent(
  subtask: HydratedDocument<TaskDoc>,
  recruit: RecruitPlain,
  step: PlaybookStepDoc,
  emitter: OrchestratorEmitter
): Promise<void> {
  const orgId = subtask.orgId;
  const allDesignations = await loadAllDesignations(orgId);
  const designation = allDesignations.find((d) => d.id === recruit.designationId)!;
  const boss = designation.parentId ? (allDesignations.find((d) => d.id === designation.parentId) ?? null) : null;

  const contract = await getActiveContract(orgId, designation.id);
  const systemPrompt = contract
    ? compileSystemPrompt(
        contract,
        { designationTitle: designation.title, boss: boss ? { title: boss.title } : null, directReports: [] },
        { title: subtask.title, description: subtask.description, category: "playbook_step", estimatedBudget: 0, approved: true }
      )
    : undefined;

  const action = await getLlmProvider(recruit.provider).act({
    designationTitle: designation.title,
    basePrompt: designation.basePrompt,
    personaPrompt: recruit.personaPrompt,
    authority: designation.authority,
    boss: boss ? { designationId: boss.id, title: boss.title } : null,
    directReports: [],
    task: { title: subtask.title, description: subtask.description, category: "playbook_step", estimatedBudget: 0, approved: true },
    systemPrompt,
    deliverables: contract?.deliverables?.map((d) => ({ name: d.name, outputSchema: d.outputSchema })),
  });

  if (action.action === "ask") {
    const payload = getStepPayload(subtask);
    subtask.payload = { ...payload, awaitingQuestion: action.question || action.reasoning };
    subtask.currentAssignee = subtask.createdBy;
    setStatus(subtask, "AWAITING_HUMAN");
    await subtask.save();
    await emitter.taskUpdated(subtask);
    await logEvent(orgId, subtask, "ASKED", recruit.id, subtask.createdBy.toString(), action.question || action.reasoning, emitter);
    return;
  }

  // decide/delegate/escalate: a draft role has no meaningful delegate/escalate
  // target for a single narrow step, so its reasoning or output is taken as
  // the step's result either way rather than stalling the whole playbook.
  // "||" rather than "??": a model can return output as a present-but-empty
  // string (observed live) rather than omitting the field, and "??" only
  // falls back on null/undefined, silently producing a blank step result.
  let output = action.output || action.reasoning;

  // The "launch" step is a spend tool call, not just narration — gated by
  // the same callTool() path any tool call goes through, no exceptions.
  // Its "approved" context isn't hardcoded true: it's a real check of the
  // sibling approval step, so the gate still refuses if this step is ever
  // reached without one (today the playbook's own dependsOn guarantees it
  // always has been, by construction).
  if (step.id === "launch" && contract) {
    const approvalSubtask = await Task.findOne({ orgId, parentTask: subtask.parentTask, playbookStepId: "approval" });
    const toolResult = await callTool(
      "linkedin_ads.launch",
      { package: output },
      { orgId, taskId: subtask._id.toString(), approved: approvalSubtask?.status === "DONE" },
      contract
    );
    await logEvent(
      orgId,
      subtask,
      toolResult.blocked ? "BLOCKED" : "DECIDED",
      recruit.id,
      null,
      `[linkedin_ads.launch] ${toolResult.summary}`,
      emitter
    );
    if (toolResult.blocked || !toolResult.ok) {
      setStatus(subtask, "REJECTED");
      await subtask.save();
      await emitter.taskUpdated(subtask);
      await getQueue().enqueuePlaybookAdvance(orgId, subtask.parentTask!.toString());
      return;
    }
    output = `${output}\n\n[linkedin_ads.launch]: ${toolResult.summary}`;
  }

  subtask.payload = { ...getStepPayload(subtask), output };
  setStatus(subtask, "DONE");
  await subtask.save();
  await emitter.taskUpdated(subtask);
  await logEvent(orgId, subtask, "DECIDED", recruit.id, null, action.reasoning, emitter);

  await getQueue().enqueuePlaybookAdvance(orgId, subtask.parentTask!.toString());
}

async function completePlaybook(
  parentTask: HydratedDocument<TaskDoc>,
  subtasks: HydratedDocument<TaskDoc>[],
  playbook: HydratedDocument<PlaybookDoc>,
  emitter: OrchestratorEmitter
): Promise<void> {
  const orgId = parentTask.orgId;
  const byStepId = new Map(subtasks.map((t) => [t.playbookStepId!, t]));

  const summary = playbook.steps
    .map((step) => {
      const subtask = byStepId.get(step.id);
      const output = getStepPayload(subtask!).output ?? "(no output)";
      return `${step.title}: ${output}`;
    })
    .join("\n\n");

  setStatus(parentTask, "DONE");
  parentTask.payload = { ...(parentTask.payload as object | undefined), output: summary };
  await parentTask.save();
  await emitter.taskUpdated(parentTask);
  await logEvent(orgId, parentTask, "DECIDED", null, null, `Playbook "${playbook.name}" completed`, emitter);
}

/**
 * The dispatcher loop: re-run after every step completes to fan out whatever
 * newly became unblocked. Runs as a queued "playbookAdvance" job in
 * production — every trigger (initial subtask creation, a step finishing,
 * this function's own "something may have become ready" recursion) enqueues
 * rather than calls directly, so independent ready steps become independent
 * jobs instead of one long synchronous recursion. No emitter parameter by
 * design, same as runClassifyHop/runActHop — see jobQueue.ts.
 */
export async function runPlaybookAdvance(orgId: string, parentTaskId: string): Promise<void> {
  const emitter = getDefaultEmitter();
  const parentTask = await Task.findOne({ _id: parentTaskId, orgId });
  if (!parentTask || !parentTask.playbookId) return;

  const playbook = await Playbook.findOne({ _id: parentTask.playbookId, orgId });
  if (!playbook) return;

  const subtasks = await Task.find({ orgId, parentTask: parentTask._id });
  const byStepId = new Map(subtasks.map((t) => [t.playbookStepId!, t]));
  const stepById = new Map(playbook.steps.map((s) => [s.id, s]));

  if (subtasks.some((t) => t.status === "REJECTED")) {
    if (parentTask.status !== "REJECTED") {
      setStatus(parentTask, "REJECTED");
      await parentTask.save();
      await emitter.taskUpdated(parentTask);
      await logEvent(orgId, parentTask, "REJECTED", null, null, "A playbook step was rejected", emitter);
    }
    return;
  }

  if (subtasks.length > 0 && subtasks.every((t) => t.status === "DONE")) {
    if (parentTask.status !== "DONE") {
      await completePlaybook(parentTask, subtasks, playbook, emitter);
    }
    return;
  }

  // Dispatch exactly one newly-ready step per call, then recurse on a fresh
  // DB read — not a loop over this snapshot. A dispatched agent step's own
  // completion (runPlaybookStepAgent) already enqueued another runPlaybookAdvance,
  // which would race with a stale in-memory loop still iterating the list
  // fetched before that completion landed, double-dispatching steps that
  // just became ready. Recursing on a fresh read after each single dispatch
  // keeps every decision based on current state; the extra calls are cheap
  // no-ops once nothing is ready. Bounded by the playbook's fixed step count.
  const readySubtask = subtasks.find(
    (subtask) => subtask.status === "PENDING" && subtask.dependsOnStepIds.every((depId) => byStepId.get(depId)?.status === "DONE")
  );
  if (!readySubtask) return;

  const step = stepById.get(readySubtask.playbookStepId!)!;
  await dispatchPlaybookStep(parentTask, readySubtask, step, byStepId, emitter);
  await getQueue().enqueuePlaybookAdvance(orgId, parentTaskId);
}

async function rejectPlaybookRun(orgId: string, parentTaskId: string, reasoning: string, emitter: OrchestratorEmitter): Promise<void> {
  const parentTask = await Task.findOne({ _id: parentTaskId, orgId });
  if (!parentTask) return;
  setStatus(parentTask, "REJECTED");
  await parentTask.save();
  await emitter.taskUpdated(parentTask);
  await logEvent(orgId, parentTask, "REJECTED", null, null, reasoning, emitter);
}

/**
 * Re-invokes a step's agent after a human answered its question — the
 * subtask-level equivalent of runActHop. Runs as a queued
 * "playbookStepResume" job in production rather than inside the request
 * that submitted the answer, same reasoning as every other hop here.
 */
export async function runPlaybookStepResume(orgId: string, subtaskId: string): Promise<void> {
  const subtask = await Task.findOne({ _id: subtaskId, orgId });
  if (!subtask) return;
  const recruit = await Recruit.findOne({ _id: subtask.currentAssignee, orgId });
  if (!recruit) return;
  const playbook = await Playbook.findOne({ _id: subtask.playbookId!, orgId });
  const step = playbook?.steps.find((s) => s.id === subtask.playbookStepId);
  if (!step) return;
  await runPlaybookStepAgent(subtask, toPlainRecruit(recruit), step, getDefaultEmitter());
}

/** Resumes a playbook *step* (not a single task) after a human answers a question or approves/rejects a spend gate. */
export async function resumePlaybookSubtaskFromHuman(
  subtask: HydratedDocument<TaskDoc>,
  decision: HumanDecisionInput,
  humanRecruit: RecruitPlain,
  emitter: OrchestratorEmitter
): Promise<HydratedDocument<TaskDoc>> {
  const orgId = subtask.orgId;
  const parentTaskId = subtask.parentTask!.toString();

  if (decision.type === "REJECT") {
    setStatus(subtask, "REJECTED");
    await subtask.save();
    await emitter.taskUpdated(subtask);
    await logEvent(orgId, subtask, "REJECTED", humanRecruit.id, null, decision.reasoning, emitter);
    await rejectPlaybookRun(orgId, parentTaskId, `Step "${subtask.title}" was rejected: ${decision.reasoning}`, emitter);
    return subtask;
  }

  if (decision.type === "ANSWER") {
    const lastAsk = await TaskEvent.findOne({ orgId, task: subtask._id, action: "ASKED", to: subtask.currentAssignee! }).sort({
      createdAt: -1,
    });
    if (!lastAsk?.from) throw new Error("No pending question found for this step");
    const askingRecruitDoc = await Recruit.findOne({ _id: lastAsk.from, orgId });
    if (!askingRecruitDoc) throw new Error("The recruit that asked this question no longer exists");

    const payload = getStepPayload(subtask);
    subtask.payload = { ...payload, awaitingQuestion: undefined };
    subtask.description = `${subtask.description}\n\nQ: ${lastAsk.reasoning}\nA: ${decision.reasoning}`;
    subtask.currentAssignee = askingRecruitDoc._id;
    setStatus(subtask, "IN_PROGRESS");
    await subtask.save();
    await emitter.taskUpdated(subtask);
    await logEvent(orgId, subtask, "ANSWERED", humanRecruit.id, askingRecruitDoc._id.toString(), decision.reasoning, emitter);

    await getQueue().enqueuePlaybookStepResume(orgId, subtask._id.toString());
    return (await Task.findOne({ _id: subtask._id, orgId })) ?? subtask;
  }

  if (decision.type === "APPROVE") {
    setStatus(subtask, "DONE");
    subtask.payload = { ...getStepPayload(subtask), output: decision.reasoning };
    await subtask.save();
    await emitter.taskUpdated(subtask);
    await logEvent(orgId, subtask, "APPROVED", humanRecruit.id, null, decision.reasoning, emitter);
    await getQueue().enqueuePlaybookAdvance(orgId, parentTaskId);
    return subtask;
  }

  throw new Error("DELEGATE is not supported for playbook steps");
}
