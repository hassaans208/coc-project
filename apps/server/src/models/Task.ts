import { Schema, model, Types } from "mongoose";
import { orgScopePlugin } from "../db/orgScopePlugin.js";

export const TASK_STATUSES = [
  "PENDING",
  "IN_PROGRESS",
  "AWAITING_HUMAN",
  "ESCALATED",
  "DELEGATED",
  "DONE",
  "REJECTED",
] as const;

export type TaskStatus = (typeof TASK_STATUSES)[number];

export interface TaskDoc {
  orgId: string;
  title: string;
  description: string;
  payload?: unknown;
  status: TaskStatus;
  currentAssignee: Types.ObjectId | null;
  createdBy: Types.ObjectId;
  hops: number;
  createdAt: Date;
  updatedAt: Date;
}

const taskSchema = new Schema<TaskDoc>(
  {
    orgId: { type: String, required: true },
    title: { type: String, required: true },
    description: { type: String, required: true },
    payload: { type: Schema.Types.Mixed },
    status: { type: String, enum: TASK_STATUSES, required: true, default: "PENDING" },
    currentAssignee: { type: Schema.Types.ObjectId, ref: "Recruit", default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: "Recruit", required: true },
    hops: { type: Number, required: true, default: 0 },
  },
  { timestamps: true }
);

taskSchema.index({ orgId: 1, currentAssignee: 1 });
taskSchema.index({ orgId: 1, createdBy: 1 });
taskSchema.plugin(orgScopePlugin, { modelName: "Task" });

export const Task = model<TaskDoc>("Task", taskSchema);
