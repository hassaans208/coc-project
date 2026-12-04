import { Schema, model, Types } from "mongoose";
import { orgScopePlugin } from "../db/orgScopePlugin.js";

export const TASK_EVENT_ACTIONS = [
  "CREATED",
  "ROUTED",
  "ESCALATED",
  "DELEGATED",
  "DECIDED",
  "APPROVED",
  "REJECTED",
  "ASKED",
  "ANSWERED",
  "BLOCKED",
  /** Logged by the stuck-task sweeper — flagged by the system, not a decision by any recruit. */
  "FLAGGED",
] as const;

export type TaskEventAction = (typeof TASK_EVENT_ACTIONS)[number];

export interface TaskEventDoc {
  orgId: string;
  task: Types.ObjectId;
  /** task.hops at the moment this event was logged — the idempotency key's hop component. */
  hop: number;
  action: TaskEventAction;
  from?: Types.ObjectId | null;
  to?: Types.ObjectId | null;
  reasoning: string;
  createdAt: Date;
  updatedAt: Date;
}

const taskEventSchema = new Schema<TaskEventDoc>(
  {
    orgId: { type: String, required: true },
    task: { type: Schema.Types.ObjectId, ref: "Task", required: true },
    hop: { type: Number, required: true },
    action: { type: String, enum: TASK_EVENT_ACTIONS, required: true },
    from: { type: Schema.Types.ObjectId, ref: "Recruit", default: null },
    to: { type: Schema.Types.ObjectId, ref: "Recruit", default: null },
    reasoning: { type: String, required: true, default: "" },
  },
  { timestamps: true }
);

taskEventSchema.index({ orgId: 1, task: 1 });
taskEventSchema.index({ orgId: 1, createdAt: -1 });
taskEventSchema.index({ orgId: 1, from: 1 });
taskEventSchema.index({ orgId: 1, to: 1 });
// Idempotency key: a retried job that already logged this (hop, action) for
// this task is a no-op, not a duplicate — load-bearing for BullMQ at-least-once delivery.
taskEventSchema.index({ orgId: 1, task: 1, hop: 1, action: 1 }, { unique: true });
taskEventSchema.plugin(orgScopePlugin, { modelName: "TaskEvent" });

export const TaskEvent = model<TaskEventDoc>("TaskEvent", taskEventSchema);
