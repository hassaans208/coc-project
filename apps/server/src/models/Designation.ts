import { Schema, model, Types } from "mongoose";
import { orgScopePlugin } from "../db/orgScopePlugin.js";

export interface DesignationAuthority {
  maxBudget: number;
  canDecide: string[];
}

export interface DesignationDoc {
  orgId: string;
  title: string;
  department: Types.ObjectId;
  parent: Types.ObjectId | null;
  authority: DesignationAuthority;
  basePrompt: string;
}

const designationSchema = new Schema<DesignationDoc>({
  orgId: { type: String, required: true },
  title: { type: String, required: true },
  department: { type: Schema.Types.ObjectId, ref: "Department", required: true },
  parent: { type: Schema.Types.ObjectId, ref: "Designation", default: null },
  authority: {
    maxBudget: { type: Number, required: true, default: 0 },
    canDecide: { type: [String], required: true, default: [] },
  },
  basePrompt: { type: String, required: true, default: "" },
});

designationSchema.index({ orgId: 1 });
designationSchema.plugin(orgScopePlugin, { modelName: "Designation" });

export const Designation = model<DesignationDoc>("Designation", designationSchema);
