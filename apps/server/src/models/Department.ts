import { Schema, model } from "mongoose";
import { orgScopePlugin } from "../db/orgScopePlugin.js";

export interface DepartmentDoc {
  orgId: string;
  name: string;
}

const departmentSchema = new Schema<DepartmentDoc>({
  orgId: { type: String, required: true },
  name: { type: String, required: true },
});

departmentSchema.index({ orgId: 1, name: 1 }, { unique: true });
departmentSchema.plugin(orgScopePlugin, { modelName: "Department" });

export const Department = model<DepartmentDoc>("Department", departmentSchema);
