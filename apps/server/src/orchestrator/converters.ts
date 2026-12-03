import type { DesignationDoc } from "../models/Designation.js";
import type { RecruitDoc } from "../models/Recruit.js";
import type { HydratedDocument } from "mongoose";
import type { DesignationPlain, RecruitPlain } from "./types.js";

export function toPlainDesignation(doc: HydratedDocument<DesignationDoc>): DesignationPlain {
  return {
    id: doc._id.toString(),
    title: doc.title,
    departmentId: doc.department.toString(),
    parentId: doc.parent ? doc.parent.toString() : null,
    authority: { maxBudget: doc.authority.maxBudget, canDecide: doc.authority.canDecide },
    basePrompt: doc.basePrompt,
  };
}

export function toPlainRecruit(doc: HydratedDocument<RecruitDoc>): RecruitPlain {
  return {
    id: doc._id.toString(),
    type: doc.type,
    name: doc.name,
    designationId: doc.designation.toString(),
    provider: doc.provider,
    model: doc.model,
    personaPrompt: doc.personaPrompt,
  };
}
