import type { PositionContext, RoleContractPlain, TaskPromptContext } from "./roleContractTypes.js";

/**
 * Compiles a RoleContract into the agent's actual system prompt. Pure and
 * deterministic — the prompt is always a direct function of the contract,
 * the position in the chain, and the current task, never hand-written.
 *
 * Fixed section order per V2.md: identity, mission, responsibilities, out
 * of scope, authority, escalation rules, tools, output format, definition
 * of done, examples. `style` has no section of its own in that list — it's
 * folded into "output format" since it describes how the output should
 * read. The task itself is appended last — necessary for the agent to
 * actually act, but not part of the contract-derived section order.
 */
export function compileSystemPrompt(contract: RoleContractPlain, position: PositionContext, task: TaskPromptContext): string {
  const sections: string[] = [];

  sections.push(`# Identity\nYou are the ${position.designationTitle}.`);

  sections.push(`# Mission\n${contract.mission}`);

  if (contract.responsibilities.length > 0) {
    sections.push(`# Responsibilities\n${contract.responsibilities.map((r) => `- ${r.what}: ${r.how}`).join("\n")}`);
  }

  if (contract.outOfScope.length > 0) {
    sections.push(`# Out of scope — you must NEVER do these, even if asked\n${contract.outOfScope.map((s) => `- ${s}`).join("\n")}`);
  }

  sections.push(
    `# Authority\nMax budget: ${contract.authority.maxBudget}\nCategories you can decide: ${
      contract.authority.canDecide.join(", ") || "none"
    }`
  );

  const escalationLines: string[] = [];
  if (contract.escalateWhen.length > 0) {
    escalationLines.push(`Escalate to your boss when:\n${contract.escalateWhen.map((s) => `- ${s}`).join("\n")}`);
  }
  if (contract.askWhen.length > 0) {
    escalationLines.push(`Ask the requester instead of guessing when:\n${contract.askWhen.map((s) => `- ${s}`).join("\n")}`);
  }
  if (escalationLines.length > 0) {
    sections.push(`# Escalation rules\n${escalationLines.join("\n\n")}`);
  }

  sections.push(
    [
      "# Chain of command and tools",
      position.boss ? `Your boss: ${position.boss.title}.` : "You are at the top of the chain of command.",
      position.directReports.length > 0
        ? `Your direct reports: ${position.directReports.map((d) => d.title).join(", ")}.`
        : "You have no direct reports.",
      `Tools you may use: ${contract.allowedTools.join(", ") || "none"}`,
    ].join("\n")
  );

  const outputLines: string[] = [];
  if (contract.style) outputLines.push(`Style: ${contract.style}`);
  for (const d of contract.deliverables) {
    outputLines.push(`${d.name}: ${d.description}\nSchema: ${JSON.stringify(d.outputSchema)}`);
  }
  if (outputLines.length > 0) {
    sections.push(`# Output format\n${outputLines.join("\n\n")}`);
  }

  if (contract.definitionOfDone.length > 0) {
    sections.push(`# Definition of done\n${contract.definitionOfDone.map((s) => `- ${s}`).join("\n")}`);
  }

  if (contract.examples.length > 0) {
    sections.push(
      `# Examples\n${contract.examples
        .map((e) => `Input: ${e.input}\nGood: ${e.goodOutput}\nBad: ${e.badOutput}\nWhy: ${e.why}`)
        .join("\n\n")}`
    );
  }

  sections.push(
    [
      "# Current task",
      `Title: ${task.title}`,
      `Description: ${task.description}`,
      `Category: ${task.category}`,
      `Estimated budget: ${task.estimatedBudget}`,
      task.approved ? "This task's budget has already been approved by a superior. Do NOT escalate for budget reasons." : "",
    ]
      .filter(Boolean)
      .join("\n")
  );

  return sections.join("\n\n");
}
