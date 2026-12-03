import { Designation, RoleContract } from "../models/index.js";
import { getDirectReports } from "./authority.js";
import { toPlainDesignation } from "./converters.js";
import type { PositionContext, RoleContractPlain } from "./roleContractTypes.js";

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

export interface RoleContractVersion extends RoleContractPlain {
  version: number;
  updatedAt: Date;
}

/** Full version history for one designation, newest first — the highest version is the active one. */
export async function listContractVersions(orgId: string, designationId: string): Promise<RoleContractVersion[]> {
  const docs = await RoleContract.find({ orgId, designation: designationId }).sort({ version: -1 });
  return docs.map((doc) => ({
    version: doc.version,
    updatedAt: doc.updatedAt,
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
  }));
}

/** Editing never mutates a published version — this always creates (current max version for the designation) + 1. */
export async function createContractVersion(
  orgId: string,
  designationId: string,
  contract: RoleContractPlain
): Promise<RoleContractVersion> {
  const latest = await RoleContract.findOne({ orgId, designation: designationId }).sort({ version: -1 });
  const version = (latest?.version ?? 0) + 1;
  const doc = await RoleContract.create({ orgId, designation: designationId, version, ...contract });
  return { version: doc.version, updatedAt: doc.updatedAt, ...contract };
}

/** The boss and direct reports of a designation, by title — what compileSystemPrompt needs beyond the contract itself. */
export async function getPositionContext(orgId: string, designationId: string): Promise<PositionContext> {
  const docs = await Designation.find({ orgId });
  const all = docs.map(toPlainDesignation);
  const designation = all.find((d) => d.id === designationId);
  if (!designation) throw new Error(`Designation ${designationId} not found`);

  const boss = designation.parentId ? (all.find((d) => d.id === designation.parentId) ?? null) : null;
  const directReports = getDirectReports(designation, all);

  return {
    designationTitle: designation.title,
    boss: boss ? { title: boss.title } : null,
    directReports: directReports.map((d) => ({ title: d.title })),
  };
}
