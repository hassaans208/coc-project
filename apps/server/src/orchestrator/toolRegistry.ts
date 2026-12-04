import { isToolAllowed } from "./tools.js";
import type { RoleContractPlain } from "./roleContractTypes.js";
import { ToolCallResult } from "../models/index.js";
import { withSpan } from "../tracing.js";

export type ToolSideEffect = "none" | "draft" | "publish" | "spend";

export interface ToolCallContext {
  orgId: string;
  taskId: string;
  /** Whether a human has approved spending/publishing for this task run. */
  approved: boolean;
}

export interface ToolResult {
  ok: boolean;
  /** Safe to log — never secrets, never raw credentials. */
  summary: string;
  data?: unknown;
}

export interface Tool {
  id: string;
  description: string;
  sideEffect: ToolSideEffect;
  handler: (input: Record<string, unknown>, context: ToolCallContext) => Promise<ToolResult>;
}

const llmGenerateTool: Tool = {
  id: "llm.generate",
  description: "Plain text/JSON generation — the agent's own reasoning call. Never has a side effect to gate.",
  sideEffect: "none",
  handler: async () => ({ ok: true, summary: "Handled inline by the agent's own act() call" }),
};

const slackPostTool: Tool = {
  id: "slack.post",
  description: "Post a message to the org's connected Slack channel.",
  sideEffect: "publish",
  // Real per-org Slack connection is Phase 5's job; this is a stub so the
  // registry and the approval gate exist now for Phase 5 to plug into.
  handler: async () => ({ ok: false, summary: "Slack integration not connected yet (Phase 5)" }),
};

export type LinkedinAdsLaunchMode = "handoff" | "api";

function getLinkedinAdsLaunchMode(): LinkedinAdsLaunchMode {
  return "handoff";
}

const linkedinAdsLaunchTool: Tool = {
  id: "linkedin_ads.launch",
  description: "Launch a paid campaign on LinkedIn Ads.",
  sideEffect: "spend",
  handler: async (input) => {
    // Per-org setting is a later phase; hardcoded default for now.
    const mode = getLinkedinAdsLaunchMode();
    if (mode === "api") {
      throw new Error("LinkedIn API not connected");
    }
    return {
      ok: true,
      summary: "Produced a handoff launch package for manual setup in LinkedIn Campaign Manager",
      data: input,
    };
  },
};

const REGISTRY: Record<string, Tool> = {
  [llmGenerateTool.id]: llmGenerateTool,
  [slackPostTool.id]: slackPostTool,
  [linkedinAdsLaunchTool.id]: linkedinAdsLaunchTool,
};

export function getTool(id: string): Tool | undefined {
  return REGISTRY[id];
}

export interface CallToolResult extends ToolResult {
  blocked: boolean;
}

/**
 * The single gate every tool call must pass through: the role's own
 * allowedTools list, then — no exceptions, whatever the role's authority —
 * a publish or spend tool additionally requires the task to already be
 * approved by a human. A blocked call never reaches the tool's handler.
 */
export async function callTool(
  toolId: string,
  input: Record<string, unknown>,
  toolContext: ToolCallContext,
  contract: RoleContractPlain
): Promise<CallToolResult> {
  return withSpan(`tool.${toolId}`, async () => {
    if (!isToolAllowed(contract, toolId)) {
      return { ok: false, blocked: true, summary: `Tool "${toolId}" is not in this role's allowedTools` };
    }

    const tool = getTool(toolId);
    if (!tool) {
      return { ok: false, blocked: true, summary: `Unknown tool "${toolId}"` };
    }

    if ((tool.sideEffect === "publish" || tool.sideEffect === "spend") && !toolContext.approved) {
      return { ok: false, blocked: true, summary: `Tool "${toolId}" requires human approval first (side effect: ${tool.sideEffect})` };
    }

    // Only a real-world side effect needs this — "none"/"draft" tools have
    // nothing to double up on. Keyed by {orgId, task, toolId}: a job retried
    // after a crash (the handler actually ran, but the job never got acked)
    // must read this instead of calling linkedin_ads.launch (or a real
    // Slack post) a second time.
    if (tool.sideEffect === "publish" || tool.sideEffect === "spend") {
      const existing = await ToolCallResult.findOne({ orgId: toolContext.orgId, task: toolContext.taskId, toolId });
      if (existing) return existing.result as CallToolResult;

      const result = await tool.handler(input, toolContext);
      const callResult: CallToolResult = { ...result, blocked: false };
      await ToolCallResult.findOneAndUpdate(
        { orgId: toolContext.orgId, task: toolContext.taskId, toolId },
        { $setOnInsert: { result: callResult } },
        { upsert: true }
      );
      return callResult;
    }

    const result = await tool.handler(input, toolContext);
    return { ...result, blocked: false };
  });
}
