export interface ResponsibilityPlain {
  what: string;
  how: string;
}

export interface DeliverablePlain {
  name: string;
  description: string;
  outputSchema: unknown;
}

export interface ExamplePlain {
  input: string;
  goodOutput: string;
  badOutput: string;
  why: string;
}

export interface RoleContractPlain {
  mission: string;
  responsibilities: ResponsibilityPlain[];
  outOfScope: string[];
  inputs: string[];
  deliverables: DeliverablePlain[];
  allowedTools: string[];
  authority: { maxBudget: number; canDecide: string[] };
  escalateWhen: string[];
  askWhen: string[];
  definitionOfDone: string[];
  style: string;
  examples: ExamplePlain[];
}

export interface PositionContext {
  designationTitle: string;
  boss: { title: string } | null;
  directReports: { title: string }[];
}

export interface TaskPromptContext {
  title: string;
  description: string;
  category: string;
  estimatedBudget: number;
  approved: boolean;
}
