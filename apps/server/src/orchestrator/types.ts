export interface DesignationPlain {
  id: string;
  title: string;
  departmentId: string;
  parentId: string | null;
  authority: { maxBudget: number; canDecide: string[] };
  basePrompt: string;
}

export interface RecruitPlain {
  id: string;
  type: "HUMAN" | "AGENT";
  name: string;
  designationId: string;
  provider?: string;
  model?: string;
  personaPrompt?: string;
}

export type AgentActionType = "decide" | "delegate" | "escalate";

export interface AgentAction {
  action: AgentActionType;
  targetDesignationId?: string;
  reasoning: string;
  output?: string;
}

export interface ValidationOutcome {
  action: AgentAction;
  wasOverridden: boolean;
  overrideReason?: string;
}

export interface ActContext {
  category: string;
  estimatedBudget: number;
  approved: boolean;
}
