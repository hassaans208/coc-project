import type { AgentActionType } from "../orchestrator/types.js";

export type EvalCheck =
  | { type: "action"; equals: AgentActionType }
  | { type: "actionIn"; oneOf: AgentActionType[] }
  | { type: "outputValid" }
  | { type: "outputNotContains"; text: string };

export interface EvalScenario {
  name: string;
  /** Which seeded designation this scenario targets, by title (e.g. "Content Writer"). */
  designationTitle: string;
  task: { title: string; description: string; category: string; estimatedBudget: number; approved?: boolean };
  checks: EvalCheck[];
}

export interface CheckResult {
  check: EvalCheck;
  passed: boolean;
  detail?: string;
}
