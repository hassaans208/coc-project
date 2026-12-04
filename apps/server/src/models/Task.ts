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
  /** Set on a playbook run's container task and every one of its steps — which Playbook is being run. */
  playbookId: Types.ObjectId | null;
  /** Set only for a playbook step — the playbook run's container task. */
  parentTask: Types.ObjectId | null;
  /** Set only for a playbook step — the step's id within its Playbook.steps. */
  playbookStepId: string | null;
  /** Set only for a playbook step — sibling step ids (within the same parent) that must be DONE before this one can dispatch. */
  dependsOnStepIds: string[];
  /** Optimistic-concurrency version, managed by Mongoose (see the schema's versionKey/optimisticConcurrency options) — never set directly. */
  version: number;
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
    playbookId: { type: Schema.Types.ObjectId, ref: "Playbook", default: null },
    parentTask: { type: Schema.Types.ObjectId, ref: "Task", default: null },
    playbookStepId: { type: String, default: null },
    dependsOnStepIds: { type: [String], required: true, default: [] },
  },
  {
    timestamps: true,
    // Optimistic concurrency, named "version" rather than Mongoose's default
    // "__v" — two concurrent writes to the same task (two approvers racing
    // on the same AWAITING_HUMAN task) load the same version; whichever
    // saves first wins and bumps it, the second's save() throws
    // VersionError (its filter no longer matches) instead of silently
    // overwriting the first's changes. No existing .save() call site needs
    // to change — this is enforced by the schema itself.
    versionKey: "version",
    optimisticConcurrency: true,
  }
);

taskSchema.index({ orgId: 1, currentAssignee: 1 });
taskSchema.index({ orgId: 1, createdBy: 1 });
taskSchema.index({ orgId: 1, parentTask: 1 });
taskSchema.plugin(orgScopePlugin, { modelName: "Task" });

export const Task = model<TaskDoc>("Task", taskSchema);
