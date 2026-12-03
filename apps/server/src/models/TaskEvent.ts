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
] as const;

export type TaskEventAction = (typeof TASK_EVENT_ACTIONS)[number];

export interface TaskEventDoc {
  orgId: string;
  task: Types.ObjectId;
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
taskEventSchema.plugin(orgScopePlugin, { modelName: "TaskEvent" });

export const TaskEvent = model<TaskEventDoc>("TaskEvent", taskEventSchema);
