import { Schema, model, Types } from "mongoose";
import { orgScopePlugin } from "../db/orgScopePlugin.js";

export interface PlaybookStepDoc {
  id: string;
  title: string;
  ownerDesignation: Types.ObjectId;
  deliverable: string;
  dependsOn: string[];
  requiresApproval: boolean;
}

export interface PlaybookDoc {
  orgId: string;
  name: string;
  triggerCategories: string[];
  description: string;
  steps: PlaybookStepDoc[];
  /** Soft delete — managed by orgScopePlugin's softDelete option, never set directly. Invisible to normal queries once set. */
  deletedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const playbookStepSchema = new Schema<PlaybookStepDoc>(
  {
    id: { type: String, required: true },
    title: { type: String, required: true },
    ownerDesignation: { type: Schema.Types.ObjectId, ref: "Designation", required: true },
    deliverable: { type: String, required: true },
    dependsOn: { type: [String], required: true, default: [] },
    requiresApproval: { type: Boolean, required: true, default: false },
  },
  { _id: false }
);

const playbookSchema = new Schema<PlaybookDoc>(
  {
    orgId: { type: String, required: true },
    name: { type: String, required: true },
    triggerCategories: { type: [String], required: true, default: [] },
    description: { type: String, required: true, default: "" },
    steps: { type: [playbookStepSchema], required: true, default: [] },
  },
  { timestamps: true }
);

playbookSchema.index({ orgId: 1 });
playbookSchema.plugin(orgScopePlugin, { modelName: "Playbook", softDelete: true });

export const Playbook = model<PlaybookDoc>("Playbook", playbookSchema);
