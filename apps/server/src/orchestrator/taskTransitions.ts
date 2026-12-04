import type { HydratedDocument } from "mongoose";
import type { TaskDoc, TaskStatus } from "../models/Task.js";

/**
 * Every TaskStatus transition actually exercised by run.ts/playbooks.ts
 * today, both for a top-level Task and for a playbook subtask/parent
 * (same field, same enum, same semantics either way). Self-loops
 * (IN_PROGRESS -> IN_PROGRESS, AWAITING_HUMAN -> AWAITING_HUMAN) are real,
 * not omissions: delegating/escalating from one agent to another keeps a
 * task IN_PROGRESS across hops, and delegating from one human to another
 * keeps it AWAITING_HUMAN.
 *
 * ESCALATED and DELEGATED have no outgoing transitions here because none
 * occur in the current code — escalateToTopOfChain (hop-limit escalation)
 * is the only thing that ever sets ESCALATED, and nothing currently resumes
 * from it; DELEGATED is defined in the TaskStatus enum but nothing actually
 * assigns it today. This table describes what the code does, not a
 * prescription for what it should do — not the place to fix either gap.
 */
const ALLOWED_TRANSITIONS: Record<TaskStatus, readonly TaskStatus[]> = {
  PENDING: ["IN_PROGRESS", "AWAITING_HUMAN", "REJECTED"],
  IN_PROGRESS: ["IN_PROGRESS", "AWAITING_HUMAN", "ESCALATED", "DONE", "REJECTED"],
  AWAITING_HUMAN: ["AWAITING_HUMAN", "IN_PROGRESS", "DONE", "REJECTED"],
  ESCALATED: [],
  DELEGATED: [],
  DONE: [],
  REJECTED: [],
};

export function canTransition(from: TaskStatus, to: TaskStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function assertTransition(from: TaskStatus, to: TaskStatus): void {
  if (!canTransition(from, to)) {
    throw new Error(`Invalid task status transition: ${from} -> ${to}`);
  }
}

/** Sugar for the common case — validates, then assigns, so a call site can't do one without the other. */
export function setStatus(task: HydratedDocument<TaskDoc>, to: TaskStatus): void {
  assertTransition(task.status, to);
  task.status = to;
}
