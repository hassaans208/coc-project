import type { RoleContractPlain } from "./roleContractTypes.js";

/**
 * Whether a contract permits a given tool id. Inert until Phase 4 gives
 * agents an actual tool-calling surface — there's no live call site yet,
 * since today an agent only ever implicitly uses "llm.generate" (its own
 * reasoning call) with no way to invoke anything else. Built now per
 * V2.md so Phase 4's tool registry has something to plug straight into:
 * a blocked call should log a BLOCKED TaskEvent rather than silently
 * failing or silently succeeding.
 */
export function isToolAllowed(contract: RoleContractPlain, toolId: string): boolean {
  return contract.allowedTools.includes(toolId);
}
