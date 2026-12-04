import { Recruit, Task } from "../models/index.js";
import { toPlainRecruit } from "./converters.js";
import { getDefaultEmitter } from "./emitter.js";
import { escalateToTopOfChain, loadAllDesignations, logEvent } from "./run.js";

const DEFAULT_STUCK_MINUTES = 30;

function getStuckThresholdMinutes(): number {
  const parsed = Number(process.env.STUCK_TASK_MINUTES);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_STUCK_MINUTES;
}

/**
 * System-level by nature — scanning for stuck tasks across every org isn't
 * a request made on behalf of any one org, so it can't go through
 * orgScopePlugin's per-request scoping. Uses the raw driver (bypassing
 * every Mongoose plugin, including orgScopePlugin) rather than adding an
 * exception to the plugin itself — the same escape hatch used for Slack's
 * cross-org installation lookup in Phase 5.
 */
async function findStuckTaskRefs(cutoff: Date): Promise<{ _id: unknown; orgId: string }[]> {
  const docs = await Task.collection
    .find({ status: "IN_PROGRESS", updatedAt: { $lt: cutoff } }, { projection: { orgId: 1 } })
    .toArray();
  return docs.map((d) => ({ _id: d._id, orgId: d.orgId as string }));
}

/**
 * Repeatable job (scheduled by apps/worker at startup, on its own queue —
 * not part of the per-task JobQueue/HopHandlers hop-chaining abstraction,
 * since this isn't triggered by any task's own lifecycle). Picks up any
 * task that's been IN_PROGRESS for longer than STUCK_TASK_MINUTES (default
 * 30): escalates it to the top of the chain of command if it's a top-level
 * task currently assigned to an agent (reusing escalateToTopOfChain's
 * existing path, same as a hop-limit escalation), otherwise just logs a
 * FLAGGED TaskEvent explaining why — a playbook subtask or a task not
 * assigned to an agent doesn't have a clean "top of chain" to escalate to
 * the way a single task does.
 */
export async function sweepStuckTasks(): Promise<void> {
  const minutes = getStuckThresholdMinutes();
  const cutoff = new Date(Date.now() - minutes * 60_000);
  const refs = await findStuckTaskRefs(cutoff);
  const emitter = getDefaultEmitter();

  for (const ref of refs) {
    const task = await Task.findOne({ _id: ref._id, orgId: ref.orgId });
    // Re-check under the org-scoped model — the raw scan above is a snapshot,
    // and the task may have moved on by the time this iteration runs.
    if (!task || task.status !== "IN_PROGRESS") continue;

    if (!task.parentTask && task.currentAssignee) {
      const recruitDoc = await Recruit.findOne({ _id: task.currentAssignee, orgId: ref.orgId });
      if (recruitDoc?.type === "AGENT") {
        const allDesignations = await loadAllDesignations(ref.orgId);
        await escalateToTopOfChain(
          task,
          toPlainRecruit(recruitDoc),
          allDesignations,
          emitter,
          `Stuck-task sweep: IN_PROGRESS for over ${minutes} minutes — force-escalated to the top of the chain of command`
        );
        continue;
      }
    }

    await logEvent(
      ref.orgId,
      task,
      "FLAGGED",
      null,
      null,
      `Stuck-task sweep: IN_PROGRESS for over ${minutes} minutes with no automatic escalation path for this task`,
      emitter
    );
  }
}
