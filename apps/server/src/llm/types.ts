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

export type AgentActionType = "decide" | "delegate" | "escalate" | "ask";

export interface AgentAction {
  action: AgentActionType;
  targetDesignationId?: string;
  reasoning: string;
  output?: string;
  /** Set only when action === "ask" — the question to send back to the requester. */
  question?: string;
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
  /**
   * Pre-compiled prompt from compileSystemPrompt(), used verbatim as the
   * live LLM prompt when present (a designation with an active RoleContract
   * has one). Falls back to the ad-hoc designationTitle/basePrompt/authority
   * fields above when absent — a designation with no contract yet still
   * works. mock.ts ignores this entirely; it only needs the structured
   * fields to make its canned decisions.
   */
  systemPrompt?: string;
  /** The active contract's deliverables, so mock.ts can produce schema-conformant output. */
  deliverables?: { name: string; outputSchema: unknown }[];
  /**
   * Present only on a retry after the first attempt's output failed schema
   * validation — appended to the prompt so the model can see what went
   * wrong rather than repeating the same mistake blind.
   */
  retryContext?: { previousOutput: string; validationError: string };
}

export interface LlmProvider {
  classify(input: ClassifyInput): Promise<ClassifyResult>;
  act(input: ActInput): Promise<AgentAction>;
}
