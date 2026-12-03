import { Schema, model } from "mongoose";

export interface DepartmentDoc {
  name: string;
}

const departmentSchema = new Schema<DepartmentDoc>({
  name: { type: String, required: true, unique: true },
});

export const Department = model<DepartmentDoc>("Department", departmentSchema);
