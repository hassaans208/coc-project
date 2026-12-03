import { Schema, model, Types } from "mongoose";

export const TASK_EVENT_ACTIONS = [
  "CREATED",
  "ROUTED",
  "ESCALATED",
  "DELEGATED",
  "DECIDED",
  "APPROVED",
  "REJECTED",
] as const;

export type TaskEventAction = (typeof TASK_EVENT_ACTIONS)[number];

export interface TaskEventDoc {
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
    task: { type: Schema.Types.ObjectId, ref: "Task", required: true },
    action: { type: String, enum: TASK_EVENT_ACTIONS, required: true },
    from: { type: Schema.Types.ObjectId, ref: "Recruit", default: null },
    to: { type: Schema.Types.ObjectId, ref: "Recruit", default: null },
    reasoning: { type: String, required: true, default: "" },
  },
  { timestamps: true }
);

taskEventSchema.index({ task: 1 });

export const TaskEvent = model<TaskEventDoc>("TaskEvent", taskEventSchema);
