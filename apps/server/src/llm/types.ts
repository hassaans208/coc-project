export interface ClassifyInput {
  rawText: string;
  departments: string[];
  categories: string[];
}

export type Urgency = "LOW" | "MEDIUM" | "HIGH";

export interface ClassifyResult {
  category: string;
  department: string;
  estimatedBudget: number;
  urgency: Urgency;
  summary: string;
}

export type AgentActionType = "decide" | "delegate" | "escalate";

export interface AgentAction {
  action: AgentActionType;
  targetDesignationId?: string;
  reasoning: string;
  output?: string;
}

export interface ActInput {
  designationTitle: string;
  basePrompt: string;
  personaPrompt?: string;
  authority: { maxBudget: number; canDecide: string[] };
  boss: { designationId: string; title: string } | null;
  directReports: { designationId: string; title: string }[];
  task: {
    title: string;
    description: string;
    category: string;
    estimatedBudget: number;
    approved: boolean;
  };
}

export interface LlmProvider {
  classify(input: ClassifyInput): Promise<ClassifyResult>;
  act(input: ActInput): Promise<AgentAction>;
}
