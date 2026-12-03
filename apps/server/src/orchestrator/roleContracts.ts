import { RoleContract } from "../models/index.js";
import type { RoleContractPlain } from "./roleContractTypes.js";

/**
 * Authority now lives on a designation's active RoleContract (the highest
 * `version` for that designation) rather than on Designation itself. A
 * designation with no contract yet falls back to its own
 * `Designation.authority` — see loadAllDesignations in run.ts — so
 * introducing contracts never breaks a designation that hasn't been given
 * one.
 */
export async function getActiveAuthorityByDesignation(
  orgId: string
): Promise<Map<string, { maxBudget: number; canDecide: string[] }>> {
  const latestPerDesignation = await RoleContract.aggregate([
    { $match: { orgId } },
    { $sort: { version: -1 } },
    { $group: { _id: "$designation", authority: { $first: "$authority" } } },
  ]);

  return new Map(latestPerDesignation.map((c) => [c._id.toString(), c.authority]));
}

/** The full active (highest-version) contract for one designation, or null if it has none yet. */
export async function getActiveContract(orgId: string, designationId: string): Promise<RoleContractPlain | null> {
  const doc = await RoleContract.findOne({ orgId, designation: designationId }).sort({ version: -1 });
  if (!doc) return null;

  return {
    mission: doc.mission,
    responsibilities: doc.responsibilities,
    outOfScope: doc.outOfScope,
    inputs: doc.inputs,
    deliverables: doc.deliverables,
    allowedTools: doc.allowedTools,
    authority: doc.authority,
    escalateWhen: doc.escalateWhen,
    askWhen: doc.askWhen,
    definitionOfDone: doc.definitionOfDone,
    style: doc.style,
    examples: doc.examples,
  };
}
