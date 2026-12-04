import { describe, expect, it } from "vitest";
import { TASK_STATUSES, type TaskStatus } from "../models/Task.js";
import { assertTransition, canTransition } from "./taskTransitions.js";

// The exact set of transitions actually exercised by run.ts/playbooks.ts —
// see the comment on ALLOWED_TRANSITIONS for why ESCALATED/DELEGATED have
// no outgoing edges and why the two self-loops are intentional.
const ALLOWED: [TaskStatus, TaskStatus][] = [
  ["PENDING", "IN_PROGRESS"],
  ["PENDING", "AWAITING_HUMAN"],
  ["PENDING", "REJECTED"],
  ["IN_PROGRESS", "IN_PROGRESS"],
  ["IN_PROGRESS", "AWAITING_HUMAN"],
  ["IN_PROGRESS", "ESCALATED"],
  ["IN_PROGRESS", "DONE"],
  ["IN_PROGRESS", "REJECTED"],
  ["AWAITING_HUMAN", "AWAITING_HUMAN"],
  ["AWAITING_HUMAN", "IN_PROGRESS"],
  ["AWAITING_HUMAN", "DONE"],
  ["AWAITING_HUMAN", "REJECTED"],
];

describe("canTransition / assertTransition", () => {
  it.each(ALLOWED)("allows %s -> %s", (from, to) => {
    expect(canTransition(from, to)).toBe(true);
    expect(() => assertTransition(from, to)).not.toThrow();
  });

  it("forbids every (from, to) pair not explicitly allowed", () => {
    const allowedSet = new Set(ALLOWED.map(([from, to]) => `${from}->${to}`));
    for (const from of TASK_STATUSES) {
      for (const to of TASK_STATUSES) {
        if (allowedSet.has(`${from}->${to}`)) continue;
        expect(canTransition(from, to)).toBe(false);
        expect(() => assertTransition(from, to)).toThrow(/Invalid task status transition/);
      }
    }
  });

  it("DONE and REJECTED are terminal — nothing transitions out of them", () => {
    for (const to of TASK_STATUSES) {
      expect(canTransition("DONE", to)).toBe(false);
      expect(canTransition("REJECTED", to)).toBe(false);
    }
  });
});
