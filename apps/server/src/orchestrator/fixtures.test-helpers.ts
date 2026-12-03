import type { DesignationPlain } from "./types.js";

const DEPARTMENT_ID = "dept-marketing";

export const cmo: DesignationPlain = {
  id: "desig-cmo",
  title: "Chief Marketing Officer",
  departmentId: DEPARTMENT_ID,
  parentId: null,
  authority: { maxBudget: 1_000_000, canDecide: ["campaign", "budget_approval", "campaign_strategy"] },
  basePrompt: "You are the CMO.",
};

export const manager: DesignationPlain = {
  id: "desig-manager",
  title: "Marketing Manager",
  departmentId: DEPARTMENT_ID,
  parentId: cmo.id,
  authority: { maxBudget: 2_000, canDecide: ["campaign", "campaign_execution", "content_approval"] },
  basePrompt: "You are the Marketing Manager.",
};

export const writer: DesignationPlain = {
  id: "desig-writer",
  title: "Content Writer",
  departmentId: DEPARTMENT_ID,
  parentId: manager.id,
  authority: { maxBudget: 500, canDecide: ["content_draft"] },
  basePrompt: "You are the Content Writer.",
};

export const designer: DesignationPlain = {
  id: "desig-designer",
  title: "Designer",
  departmentId: DEPARTMENT_ID,
  parentId: manager.id,
  authority: { maxBudget: 500, canDecide: ["design_draft"] },
  basePrompt: "You are the Designer.",
};

export const allDesignations: DesignationPlain[] = [cmo, manager, writer, designer];
export const departmentId = DEPARTMENT_ID;
