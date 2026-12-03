import { Schema, model, Types } from "mongoose";

export interface DesignationAuthority {
  maxBudget: number;
  canDecide: string[];
}

export interface DesignationDoc {
  title: string;
  department: Types.ObjectId;
  parent: Types.ObjectId | null;
  authority: DesignationAuthority;
  basePrompt: string;
}

const designationSchema = new Schema<DesignationDoc>({
  title: { type: String, required: true },
  department: { type: Schema.Types.ObjectId, ref: "Department", required: true },
  parent: { type: Schema.Types.ObjectId, ref: "Designation", default: null },
  authority: {
    maxBudget: { type: Number, required: true, default: 0 },
    canDecide: { type: [String], required: true, default: [] },
  },
  basePrompt: { type: String, required: true, default: "" },
});

export const Designation = model<DesignationDoc>("Designation", designationSchema);
