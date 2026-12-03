import type { Types } from "mongoose";
import { Task, TaskEvent } from "../models/index.js";

/**
 * Within-org event visibility: a recruit may see a task's events if they
 * created it, are currently assigned to it, or appear as from/to in any of
 * its events (covers "approved it" and any past hop, not just the current
 * assignment). org:admin bypasses this and sees every task in the org —
 * callers are responsible for checking that role before calling in.
 */
export async function getVisibleTaskIdsForRecruit(orgId: string, recruitId: string): Promise<string[]> {
  const [created, assigned, participant] = await Promise.all([
    Task.distinct("_id", { orgId, createdBy: recruitId }),
    Task.distinct("_id", { orgId, currentAssignee: recruitId }),
    TaskEvent.distinct("task", { orgId, $or: [{ from: recruitId }, { to: recruitId }] }),
  ]);
  return Array.from(new Set([...created, ...assigned, ...participant].map(String)));
}

/** The inverse relation: which recruits can see a given task, per the same rule. */
export async function getVisibleRecruitIdsForTask(
  orgId: string,
  taskId: Types.ObjectId,
  createdBy: Types.ObjectId,
  currentAssignee: Types.ObjectId | null
): Promise<string[]> {
  const events = await TaskEvent.find({ orgId, task: taskId }).select("from to");
  const ids = new Set<string>([createdBy.toString()]);
  if (currentAssignee) ids.add(currentAssignee.toString());
  for (const event of events) {
    if (event.from) ids.add(event.from.toString());
    if (event.to) ids.add(event.to.toString());
  }
  return Array.from(ids);
}
