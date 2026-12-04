import mongoose, { type HydratedDocument } from "mongoose";
import { getLlmProvider } from "../llm/index.js";
import { Department, Designation, Recruit, Task, TaskEvent } from "../models/index.js";
import type { TaskDoc } from "../models/Task.js";
import type { TaskEventAction } from "../models/TaskEvent.js";
import { getDirectReports, getTopOfChain, isWithinAuthority } from "./authority.js";
import { toPlainDesignation, toPlainRecruit } from "./converters.js";
import { noopEmitter, type OrchestratorEmitter } from "./emitter.js";
import { hasExceededHopLimit } from "./hopLimit.js";
import { routeToDesignation } from "./route.js";
import type { DesignationPlain, RecruitPlain } from "./types.js";
import { validateAgentAction } from "./validate.js";
import { getActiveAuthorityByDesignation, getActiveContract } from "./roleContracts.js";
import { compileSystemPrompt } from "./compileSystemPrompt.js";
import { validateOutput } from "./outputGuard.js";
import { createSubtasksForPlaybook, matchPlaybook, resumePlaybookSubtaskFromHuman } from "./playbooks.js";
import { getQueue } from "./queue.js";
import { getDefaultEmitter } from "./emitter.js";
import { setStatus } from "./taskTransitions.js";
import { TaskConflictError } from "./errors.js";
import { withSpan } from "../tracing.js";
import { logger } from "../logger.js";

interface TaskPayload {
  category: string;
  department: string;
  estimatedBudget: number;
  urgency: string;
  summary: string;
  approved: boolean;
  output?: string;
  /** Set while a task is routed back to its requester for a clarifying answer. */
  awaitingQuestion?: string;
}

function getPayload(task: HydratedDocument<TaskDoc>): TaskPayload | null {
  return (task.payload as TaskPayload | undefined) ?? null;
}

/**
 * Idempotent upsert keyed on {orgId, task, hop, action} — a job retried
 * after a crash (where the first attempt actually succeeded) finds the
 * event already there and this is a no-op, including skipping the emitter
 * call, instead of writing a duplicate TaskEvent.
 */
export async function logEvent(
  orgId: string,
  task: HydratedDocument<TaskDoc>,
  action: TaskEventAction,
  from: string | null,
  to: string | null,
  reasoning: string,
  emitter: OrchestratorEmitter
) {
  const result = await TaskEvent.findOneAndUpdate(
    { orgId, task: task._id, hop: task.hops, action },
    { $setOnInsert: { from: from ?? undefined, to: to ?? undefined, reasoning } },
    { upsert: true, new: true, includeResultMetadata: true } as const
  );
  if (result.lastErrorObject?.upserted && result.value) {
    await emitter.taskEvent(result.value);
  }
}

export async function loadAllDesignations(orgId: string): Promise<DesignationPlain[]> {
  const [docs, contractAuthorityByDesignation] = await Promise.all([
    Designation.find({ orgId }),
    getActiveAuthorityByDesignation(orgId),
  ]);
  // Authority now comes from a designation's active RoleContract where one
  // exists; Designation.authority remains the fallback for any designation
  // that hasn't been given a contract yet.
  return docs.map((doc) => {
    const plain = toPlainDesignation(doc);
    const contractAuthority = contractAuthorityByDesignation.get(doc._id.toString());
    return contractAuthority ? { ...plain, authority: contractAuthority } : plain;
  });
}

export async function findRecruitForDesignation(
  orgId: string,
  designationId: string
): Promise<HydratedDocument<import("../models/Recruit.js").RecruitDoc> | null> {
  return Recruit.findOne({ orgId, designation: designationId });
}

interface CreateTaskInput {
  orgId: string;
  title: string;
  description: string;
  createdBy: string;
}

export async function createTask(input: CreateTaskInput, emitter: OrchestratorEmitter = noopEmitter): Promise<HydratedDocument<TaskDoc>> {
  // The root of this task's whole trace — every later hop's job span
  // (classify, act, playbookAdvance, playbookStepResume, however many
  // there end up being, however many processes they run in) nests under
  // this one, via the trace context captured into each job's data at
  // enqueue time. Ends once this function's own work is done, same as any
  // other span — ending it doesn't break later spans from still linking to
  // it as their ancestor, that link is just an id, not a live reference.
  return withSpan("task.create", async (span) => {
    const { orgId } = input;
    const task = await Task.create({
      orgId,
      title: input.title,
      description: input.description,
      status: "PENDING",
      currentAssignee: null,
      createdBy: input.createdBy,
      hops: 0,
    });
    span.setAttribute("orgId", orgId);
    span.setAttribute("taskId", task._id.toString());
    logger.info({ orgId, taskId: task._id.toString() }, "task created");
    await emitter.taskUpdated(task);
    await logEvent(orgId, task, "CREATED", null, null, "Task created", emitter);
    await getQueue().enqueueClassify(orgId, task._id.toString());
    // Re-fetch rather than returning the pre-classify `task` object: with
    // the inline adapter (tests, dev without Redis) everything above has
    // already run to completion by the time enqueueClassify resolves, so
    // this reflects final state. With the real queue it resolves almost
    // immediately — the caller gets back "created, routing" state and
    // listens for task:updated for anything past that, same as it
    // already does for agent hops.
    return (await Task.findOne({ _id: task._id, orgId })) ?? task;
  });
}

/**
 * The classify hop: picks a playbook or routes to a designation, then either
 * kicks off the playbook's subtasks or enqueues the first act hop. Runs as a
 * queued job in production; the inline test/dev adapter calls it directly
 * from createTask and awaits it, so createTask's own return still reflects
 * fully-settled state in that case — same as before this was split out.
 * Has no emitter parameter by design (see jobQueue.ts) — uses the
 * process-level default emitter instead, since a real job has no
 * request/socket to inherit one from.
 */
export async function runClassifyHop(orgId: string, taskId: string): Promise<void> {
  const task = await Task.findOne({ _id: taskId, orgId });
  if (!task) return;
  const emitter = getDefaultEmitter();

  const departments = await Department.find({ orgId });
  const allDesignations = await loadAllDesignations(orgId);
  const categories = Array.from(new Set(allDesignations.flatMap((d) => d.authority.canDecide)));

  const classification = await getLlmProvider().classify({
    rawText: `${task.title}\n${task.description}`,
    departments: departments.map((d) => d.name),
    categories,
  });

  const playbook = await matchPlaybook(orgId, classification.category);
  if (playbook) {
    task.payload = {
      category: classification.category,
      department: classification.department,
      estimatedBudget: classification.estimatedBudget,
      urgency: classification.urgency,
      summary: classification.summary,
      approved: false,
    } satisfies TaskPayload;
    setStatus(task, "IN_PROGRESS");
    await task.save();
    await emitter.taskUpdated(task);
    await createSubtasksForPlaybook(task, playbook, emitter);
    return;
  }

  const matchedDepartment =
    departments.find((d) => d.name.toLowerCase() === classification.department.toLowerCase()) ?? departments[0];

  if (!matchedDepartment) {
    setStatus(task, "REJECTED");
    await task.save();
    await emitter.taskUpdated(task);
    await logEvent(orgId, task, "REJECTED", null, null, "No department exists to route this task", emitter);
    return;
  }

  const designation = routeToDesignation(
    { category: classification.category, departmentId: matchedDepartment._id.toString() },
    allDesignations
  );

  if (!designation) {
    setStatus(task, "REJECTED");
    await task.save();
    await emitter.taskUpdated(task);
    await logEvent(orgId, task, "REJECTED", null, null, `No designation in ${matchedDepartment.name} covers category "${classification.category}"`, emitter);
    return;
  }

  const recruit = await findRecruitForDesignation(orgId, designation.id);
  if (!recruit) {
    setStatus(task, "REJECTED");
    await task.save();
    await emitter.taskUpdated(task);
    await logEvent(orgId, task, "REJECTED", null, null, `No recruit fills designation "${designation.title}"`, emitter);
    return;
  }

  task.payload = {
    category: classification.category,
    department: matchedDepartment.name,
    estimatedBudget: classification.estimatedBudget,
    urgency: classification.urgency,
    summary: classification.summary,
    approved: false,
  } satisfies TaskPayload;
  task.currentAssignee = recruit._id;
  setStatus(task, recruit.type === "HUMAN" ? "AWAITING_HUMAN" : "IN_PROGRESS");
  await task.save();
  await emitter.taskUpdated(task);
  await logEvent(orgId, task, "ROUTED", null, recruit._id.toString(), classification.summary, emitter);

  if (recruit.type === "AGENT") {
    await getQueue().enqueueActHop(orgId, task._id.toString());
  }
}

/** The act hop: re-fetches the task fresh (a prior crash may have left it mid-chain) and runs the agent decide/delegate/escalate loop. No emitter parameter — see runClassifyHop above. */
export async function runActHop(orgId: string, taskId: string): Promise<void> {
  const task = await Task.findOne({ _id: taskId, orgId });
  if (!task) return;
  await advanceAgentChain(task, getDefaultEmitter());
}

export async function escalateToTopOfChain(
  task: HydratedDocument<TaskDoc>,
  fromRecruit: RecruitPlain,
  allDesignations: DesignationPlain[],
  emitter: OrchestratorEmitter,
  reasoning: string = "Hop limit reached — force-escalated to the top of the chain of command"
) {
  const orgId = task.orgId;
  const actingDesignation = allDesignations.find((d) => d.id === fromRecruit.designationId)!;
  const top = getTopOfChain(actingDesignation, allDesignations);
  const topRecruit = await findRecruitForDesignation(orgId, top.id);

  setStatus(task, "ESCALATED");
  task.currentAssignee = topRecruit?._id ?? null;
  await task.save();
  await emitter.taskUpdated(task);
  await logEvent(
    orgId,
    task,
    "ESCALATED",
    fromRecruit.id,
    topRecruit?._id.toString() ?? null,
    reasoning,
    emitter
  );
}

/**
 * Routes the task back to its original requester with a clarifying
 * question, rather than letting the agent guess. The requester is always
 * task.createdBy — not necessarily whoever is above the asking agent in the
 * hierarchy — since a question belongs to whoever asked for the work.
 */
async function handleAsk(
  task: HydratedDocument<TaskDoc>,
  recruit: RecruitPlain,
  questionText: string,
  emitter: OrchestratorEmitter
): Promise<void> {
  const orgId = task.orgId;
  const payload = getPayload(task);
  if (payload) {
    // Mongoose's Mixed type doesn't reliably detect in-place mutation of the
    // same object reference — always assign a new object so task.save()
    // actually persists the change (confirmed by a test that re-fetched the
    // task from the DB and found the mutated field missing).
    task.payload = { ...payload, awaitingQuestion: questionText };
  }
  task.currentAssignee = task.createdBy;
  setStatus(task, "AWAITING_HUMAN");
  await task.save();
  await emitter.taskUpdated(task);
  await logEvent(orgId, task, "ASKED", recruit.id, task.createdBy.toString(), questionText, emitter);
}

export async function advanceAgentChain(task: HydratedDocument<TaskDoc>, emitter: OrchestratorEmitter = noopEmitter): Promise<void> {
  const orgId = task.orgId;
  const allDesignations = await loadAllDesignations(orgId);

  // eslint-disable-next-line no-constant-condition
  while (true) {
    const payload = getPayload(task);
    if (!payload || !task.currentAssignee) return;

    const recruitDoc = await Recruit.findOne({ _id: task.currentAssignee, orgId });
    if (!recruitDoc || recruitDoc.type !== "AGENT") return;

    if (hasExceededHopLimit(task.hops)) {
      await escalateToTopOfChain(task, toPlainRecruit(recruitDoc), allDesignations, emitter);
      return;
    }

    const recruit = toPlainRecruit(recruitDoc);
    const designation = allDesignations.find((d) => d.id === recruit.designationId)!;
    const bossDesignation = designation.parentId ? allDesignations.find((d) => d.id === designation.parentId) ?? null : null;
    const directReports = getDirectReports(designation, allDesignations);

    const contract = await getActiveContract(orgId, designation.id);
    const deliverable = contract?.deliverables?.[0];
    const context = { category: payload.category, estimatedBudget: payload.estimatedBudget, approved: payload.approved };

    const callAgent = (retryContext?: { previousOutput: string; validationError: string }) => {
      const basePrompt = contract
        ? compileSystemPrompt(
            contract,
            {
              designationTitle: designation.title,
              boss: bossDesignation ? { title: bossDesignation.title } : null,
              directReports: directReports.map((d) => ({ title: d.title })),
            },
            {
              title: task.title,
              description: task.description,
              category: payload.category,
              estimatedBudget: payload.estimatedBudget,
              approved: payload.approved,
            }
          )
        : undefined;
      const systemPrompt =
        basePrompt && retryContext
          ? `${basePrompt}\n\n# Your previous attempt was invalid\nPrevious output: ${retryContext.previousOutput}\nValidation error: ${retryContext.validationError}\nTry again, following the output schema exactly.`
          : basePrompt;

      return getLlmProvider(recruit.provider).act({
        designationTitle: designation.title,
        basePrompt: designation.basePrompt,
        personaPrompt: recruit.personaPrompt,
        authority: designation.authority,
        boss: bossDesignation ? { designationId: bossDesignation.id, title: bossDesignation.title } : null,
        directReports: directReports.map((d) => ({ designationId: d.id, title: d.title })),
        task: {
          title: task.title,
          description: task.description,
          category: payload.category,
          estimatedBudget: payload.estimatedBudget,
          approved: payload.approved,
        },
        systemPrompt,
        deliverables: contract?.deliverables?.map((d) => ({ name: d.name, outputSchema: d.outputSchema })),
        retryContext,
      });
    };

    const rawAction = await callAgent();
    let outcome = validateAgentAction(rawAction, designation, allDesignations, context);

    if (outcome.action.action === "ask") {
      await handleAsk(task, recruit, outcome.action.question || outcome.action.reasoning, emitter);
      return;
    }

    if (outcome.action.action === "decide") {
      const validation = validateOutput(outcome.action.output, deliverable);

      if (!validation.valid) {
        const retryRawAction = await callAgent({ previousOutput: outcome.action.output ?? "", validationError: validation.error! });
        const retryOutcome = validateAgentAction(retryRawAction, designation, allDesignations, context);

        if (retryOutcome.action.action === "ask") {
          await handleAsk(task, recruit, retryOutcome.action.question || retryOutcome.action.reasoning, emitter);
          return;
        }

        if (retryOutcome.action.action === "decide") {
          const retryValidation = validateOutput(retryOutcome.action.output, deliverable);
          outcome = retryValidation.valid
            ? retryOutcome
            : validateAgentAction(
                {
                  action: "escalate",
                  targetDesignationId: bossDesignation?.id,
                  reasoning: `Invalid output after one retry: ${retryValidation.error}`,
                },
                designation,
                allDesignations,
                context
              );
        } else {
          // The agent changed its mind on retry (delegate/escalate instead
          // of fixing its output) — let that stand rather than forcing it.
          outcome = retryOutcome;
        }
      }
    }

    const reasoning = outcome.wasOverridden
      ? `${outcome.action.reasoning} (overridden: ${outcome.overrideReason})`
      : outcome.action.reasoning;

    if (outcome.action.action === "decide") {
      setStatus(task, "DONE");
      task.payload = { ...payload, output: outcome.action.output };
      await task.save();
      await emitter.taskUpdated(task);
      await logEvent(orgId, task, "DECIDED", recruit.id, null, reasoning, emitter);
      return;
    }

    const targetDesignation = allDesignations.find((d) => d.id === outcome.action.targetDesignationId);
    if (!targetDesignation) {
      await escalateToTopOfChain(task, recruit, allDesignations, emitter);
      return;
    }

    const targetRecruit = await findRecruitForDesignation(orgId, targetDesignation.id);
    if (!targetRecruit) {
      setStatus(task, "REJECTED");
      await task.save();
      await emitter.taskUpdated(task);
      await logEvent(orgId, task, "REJECTED", recruit.id, null, `No recruit fills designation "${targetDesignation.title}"`, emitter);
      return;
    }

    task.currentAssignee = targetRecruit._id;
    task.hops += 1;
    const action = outcome.action.action === "escalate" ? "ESCALATED" : "DELEGATED";
    setStatus(task, targetRecruit.type === "HUMAN" ? "AWAITING_HUMAN" : "IN_PROGRESS");
    await task.save();
    await emitter.taskUpdated(task);
    await logEvent(orgId, task, action, recruit.id, targetRecruit._id.toString(), reasoning, emitter);

    if (targetRecruit.type === "HUMAN") {
      return;
    }
    // loop continues for the next agent hop
  }
}

export type HumanDecisionType = "APPROVE" | "REJECT" | "DELEGATE" | "ANSWER";

export interface HumanDecisionInput {
  type: HumanDecisionType;
  targetDesignationId?: string;
  reasoning: string;
}

export async function resumeFromHuman(
  orgId: string,
  taskId: string,
  decision: HumanDecisionInput,
  emitter: OrchestratorEmitter = noopEmitter
): Promise<HydratedDocument<TaskDoc>> {
  const task = await Task.findOne({ _id: taskId, orgId });
  if (!task) throw new Error("Task not found");
  if (task.status !== "AWAITING_HUMAN") throw new Error("Task is not awaiting a human decision");

  const humanRecruitDoc = await Recruit.findOne({ _id: task.currentAssignee, orgId });
  if (!humanRecruitDoc) throw new Error("Current assignee not found");
  const humanRecruit = toPlainRecruit(humanRecruitDoc);

  // Two concurrent decisions on the same AWAITING_HUMAN task (two approvers
  // racing) both pass the precondition check above, loading the same
  // version — whichever's task.save() below runs first wins and bumps it;
  // the second's save() throws VersionError (its filter no longer matches
  // the now-stale version it loaded) instead of silently overwriting the
  // first's changes. Converted to a typed error here so the route layer
  // can map it to a 409 rather than a generic 500.
  try {
    return await applyHumanDecision(orgId, task, decision, humanRecruitDoc, humanRecruit, emitter);
  } catch (err) {
    if (err instanceof mongoose.Error.VersionError) {
      throw new TaskConflictError();
    }
    throw err;
  }
}

async function applyHumanDecision(
  orgId: string,
  task: HydratedDocument<TaskDoc>,
  decision: HumanDecisionInput,
  humanRecruitDoc: HydratedDocument<import("../models/Recruit.js").RecruitDoc>,
  humanRecruit: RecruitPlain,
  emitter: OrchestratorEmitter
): Promise<HydratedDocument<TaskDoc>> {
  if (task.parentTask) {
    return resumePlaybookSubtaskFromHuman(task, decision, humanRecruit, emitter);
  }

  if (decision.type === "REJECT") {
    setStatus(task, "REJECTED");
    await task.save();
    await emitter.taskUpdated(task);
    await logEvent(orgId, task, "REJECTED", humanRecruit.id, null, decision.reasoning, emitter);
    return task;
  }

  if (decision.type === "ANSWER") {
    const lastAsk = await TaskEvent.findOne({ orgId, task: task._id, action: "ASKED", to: humanRecruitDoc._id }).sort({
      createdAt: -1,
    });
    if (!lastAsk?.from) throw new Error("No pending question found for this task");

    const askingRecruit = await Recruit.findOne({ _id: lastAsk.from, orgId });
    if (!askingRecruit) throw new Error("The recruit that asked this question no longer exists");

    const payload = getPayload(task);
    if (payload) {
      // The Q&A pair goes into the task description so the asking agent's
      // next act() call sees it as context; here we just clear the pending
      // flag. New object reference, not an in-place mutation — see the
      // Mixed-type note in handleAsk above.
      task.payload = { ...payload, awaitingQuestion: undefined };
    }
    task.description = `${task.description}\n\nQ: ${lastAsk.reasoning}\nA: ${decision.reasoning}`;
    task.currentAssignee = askingRecruit._id;
    setStatus(task, "IN_PROGRESS");
    await task.save();
    await emitter.taskUpdated(task);
    await logEvent(orgId, task, "ANSWERED", humanRecruit.id, askingRecruit._id.toString(), decision.reasoning, emitter);

    if (askingRecruit.type === "AGENT") {
      await getQueue().enqueueActHop(orgId, task._id.toString());
      return (await Task.findOne({ _id: task._id, orgId })) ?? task;
    }
    return task;
  }

  if (decision.type === "APPROVE") {
    const payload = getPayload(task);
    // Everything below derives the next task.payload from this one
    // approved-true snapshot, not from re-reading task.payload — avoids
    // silently reverting the approval if a later branch also touches payload.
    const approvedPayload = payload ? { ...payload, approved: true } : undefined;
    if (approvedPayload) task.payload = approvedPayload;

    const lastEscalation = await TaskEvent.findOne({ orgId, task: task._id, action: "ESCALATED", to: humanRecruitDoc._id }).sort({
      createdAt: -1,
    });

    if (lastEscalation?.from) {
      const escalatorRecruit = await Recruit.findOne({ _id: lastEscalation.from, orgId });
      if (escalatorRecruit) {
        task.currentAssignee = escalatorRecruit._id;
        setStatus(task, "IN_PROGRESS");
        await task.save();
        await emitter.taskUpdated(task);
        await logEvent(orgId, task, "APPROVED", humanRecruit.id, escalatorRecruit._id.toString(), decision.reasoning, emitter);
        if (escalatorRecruit.type === "AGENT") {
          await getQueue().enqueueActHop(orgId, task._id.toString());
          return (await Task.findOne({ _id: task._id, orgId })) ?? task;
        }
        return task;
      }
    }

    setStatus(task, "DONE");
    if (approvedPayload) task.payload = { ...approvedPayload, output: decision.reasoning };
    await task.save();
    await emitter.taskUpdated(task);
    await logEvent(orgId, task, "APPROVED", humanRecruit.id, null, decision.reasoning, emitter);
    return task;
  }

  // DELEGATE
  const allDesignations = await loadAllDesignations(orgId);
  const humanDesignation = allDesignations.find((d) => d.id === humanRecruit.designationId)!;
  const outcome = validateAgentAction(
    { action: "delegate", targetDesignationId: decision.targetDesignationId, reasoning: decision.reasoning },
    humanDesignation,
    allDesignations,
    { category: getPayload(task)?.category ?? "", estimatedBudget: getPayload(task)?.estimatedBudget ?? 0, approved: true }
  );

  if (outcome.action.action !== "delegate" || !outcome.action.targetDesignationId) {
    throw new Error("Could not resolve a valid delegate target");
  }

  const targetRecruit = await findRecruitForDesignation(orgId, outcome.action.targetDesignationId);
  if (!targetRecruit) throw new Error("No recruit fills the delegate target designation");

  task.currentAssignee = targetRecruit._id;
  task.hops += 1;
  setStatus(task, targetRecruit.type === "HUMAN" ? "AWAITING_HUMAN" : "IN_PROGRESS");
  await task.save();
  await emitter.taskUpdated(task);
  await logEvent(orgId, task, "DELEGATED", humanRecruit.id, targetRecruit._id.toString(), decision.reasoning, emitter);

  if (targetRecruit.type === "AGENT") {
    await getQueue().enqueueActHop(orgId, task._id.toString());
    return (await Task.findOne({ _id: task._id, orgId })) ?? task;
  }

  return task;
}
