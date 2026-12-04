import { Schema, model, Types } from "mongoose";
import { orgScopePlugin } from "../db/orgScopePlugin.js";

export interface ToolCallResultDoc {
  orgId: string;
  task: Types.ObjectId;
  toolId: string;
  result: { ok: boolean; summary: string; data?: unknown; blocked: boolean };
  createdAt: Date;
  updatedAt: Date;
}

const toolCallResultSchema = new Schema<ToolCallResultDoc>(
  {
    orgId: { type: String, required: true },
    task: { type: Schema.Types.ObjectId, ref: "Task", required: true },
    toolId: { type: String, required: true },
    result: { type: Schema.Types.Mixed, required: true },
  },
  { timestamps: true }
);

// Idempotency key for a tool call with a real-world side effect (publish/
// spend) — a job retried after a crash (where the first attempt's handler
// actually ran) must read this instead of calling the handler again.
toolCallResultSchema.index({ orgId: 1, task: 1, toolId: 1 }, { unique: true });
toolCallResultSchema.plugin(orgScopePlugin, { modelName: "ToolCallResult" });

export const ToolCallResult = model<ToolCallResultDoc>("ToolCallResult", toolCallResultSchema);
