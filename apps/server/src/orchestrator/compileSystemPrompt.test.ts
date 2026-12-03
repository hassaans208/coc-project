import { describe, expect, it } from "vitest";
import { compileSystemPrompt } from "./compileSystemPrompt.js";
import type { PositionContext, RoleContractPlain, TaskPromptContext } from "./roleContractTypes.js";

// Lifted directly from V2.md's "quality bar" example contract.
const contentWriterContract: RoleContractPlain = {
  mission: "Write clear, on-brand marketing copy that the Marketing Manager can use without rewriting.",
  responsibilities: [
    {
      what: "Write ad copy, posts and short marketing text from a brief",
      how: "Read the brief, identify audience and one main message, write the requested number of variants, each with a different angle (benefit, problem, proof)",
    },
    {
      what: "Respect channel limits",
      how: "Check character limits for the channel in the brief (LinkedIn intro text, headline) and stay within them",
    },
    {
      what: "Flag risky claims",
      how: 'If the brief asks for numbers, guarantees, health, legal or financial claims not given in the brief, do not invent them; list them under "needs confirmation"',
    },
  ],
  outOfScope: [
    "Approving budgets or spending money",
    "Publishing or scheduling anything",
    "Choosing targeting or audiences",
    "Inventing statistics, testimonials, client names or prices",
    "Talking about competitors by name",
  ],
  inputs: ["brief.goal", "brief.audience", "brief.channel", "brief.keyMessage"],
  deliverables: [
    {
      name: "adVariants",
      description: "Ad copy variants with confirmation flags for uncertain claims",
      outputSchema: { variants: [{ angle: "string", headline: "string", body: "string", cta: "string" }], needsConfirmation: ["string"] },
    },
  ],
  allowedTools: ["llm.generate"],
  authority: { maxBudget: 0, canDecide: ["content"] },
  escalateWhen: ["The request asks for anything in outOfScope", "The brief conflicts with itself"],
  askWhen: ["Audience or channel is missing from the brief"],
  definitionOfDone: [
    "Requested number of variants, each with a different angle",
    "Every variant within channel limits",
    "No invented facts; uncertain claims listed in needsConfirmation",
  ],
  style: "Plain English, active voice, no hype words, one idea per sentence",
  examples: [
    {
      input: "Brief: LinkedIn, HR managers in UAE, promote payroll software",
      goodOutput: "3 variants: time saved on payroll, fewer errors, local compliance",
      badOutput: "'Trusted by 500+ UAE companies' (number not in brief)",
      why: "Invented proof erodes trust and can be false advertising",
    },
  ],
};

const minimalApproverContract: RoleContractPlain = {
  mission: "Own final budget sign-off for the Marketing department.",
  responsibilities: [],
  outOfScope: [],
  inputs: [],
  deliverables: [],
  allowedTools: [],
  authority: { maxBudget: 1_000_000, canDecide: ["budget_approval"] },
  escalateWhen: [],
  askWhen: [],
  definitionOfDone: [],
  style: "",
  examples: [],
};

const position: PositionContext = {
  designationTitle: "Content Writer",
  boss: { title: "Marketing Manager" },
  directReports: [],
};

const topOfChainPosition: PositionContext = {
  designationTitle: "Chief Marketing Officer",
  boss: null,
  directReports: [{ title: "Marketing Manager" }],
};

const task: TaskPromptContext = {
  title: "LinkedIn ad for payroll software",
  description: "3 variants targeting HR managers in UAE",
  category: "content_draft",
  estimatedBudget: 0,
  approved: false,
};

describe("compileSystemPrompt", () => {
  it("compiles a fully-populated contract in the fixed section order", () => {
    expect(compileSystemPrompt(contentWriterContract, position, task)).toMatchSnapshot();
  });

  it("compiles a minimal contract, omitting empty sections", () => {
    expect(compileSystemPrompt(minimalApproverContract, topOfChainPosition, task)).toMatchSnapshot();
  });

  it("notes when the task's budget is already approved", () => {
    const approvedTask: TaskPromptContext = { ...task, approved: true, estimatedBudget: 5000 };
    const result = compileSystemPrompt(contentWriterContract, position, approvedTask);
    expect(result).toContain("already been approved by a superior");
  });

  it("is a pure function — identical inputs produce identical output", () => {
    const first = compileSystemPrompt(contentWriterContract, position, task);
    const second = compileSystemPrompt(contentWriterContract, position, task);
    expect(first).toBe(second);
  });

  it("includes the JSON-encoded output schema so the model knows the expected shape", () => {
    const result = compileSystemPrompt(contentWriterContract, position, task);
    expect(result).toContain('"variants"');
    expect(result).toContain("needsConfirmation");
  });
});
