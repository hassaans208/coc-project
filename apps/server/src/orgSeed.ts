import mongoose from "mongoose";
import { Department, Designation, Playbook, Recruit, RoleContract } from "./models/index.js";
import {
  adsSpecialistContract,
  cmoContract,
  contentWriterContract,
  designerContract,
  marketingManagerContract,
} from "./roleContractSeeds.js";
import type { RoleContractPlain } from "./orchestrator/roleContractTypes.js";

/**
 * Seeds the default Marketing department/hierarchy for one org. Safe to call
 * concurrently for the same brand-new org: wrapped in a transaction backed
 * by the {orgId, name} unique index on Department. If the transaction fails
 * for *any* reason — a plain duplicate-key error, or a TransientTransactionError
 * from two sessions racing on the same new org (observed under concurrent
 * load in testing; withTransaction's own retry doesn't always absorb it) —
 * the recovery is the same: check whether the department exists now. If it
 * does, someone else won the race and this call is a no-op. If it still
 * doesn't, the failure was real and gets rethrown.
 */
export async function seedOrgDefaults(orgId: string, cmoEmail: string): Promise<"seeded" | "already-seeded"> {
  const existing = await Department.findOne({ orgId });
  if (existing) return "already-seeded";

  const session = await mongoose.startSession();

  try {
    await session.withTransaction(async () => {
      const [marketing] = await Department.create([{ orgId, name: "Marketing" }], { session });

      const [cmoDesignation] = await Designation.create(
        [
          {
            orgId,
            title: "Chief Marketing Officer",
            department: marketing._id,
            parent: null,
            authority: { maxBudget: 1_000_000, canDecide: ["campaign", "budget_approval", "campaign_strategy"] },
            basePrompt:
              "You are the Chief Marketing Officer. You own final budget sign-off and brand strategy for the Marketing department.",
          },
        ],
        { session }
      );

      const [managerDesignation] = await Designation.create(
        [
          {
            orgId,
            title: "Marketing Manager",
            department: marketing._id,
            parent: cmoDesignation._id,
            authority: { maxBudget: 2_000, canDecide: ["campaign", "campaign_execution", "content_approval"] },
            basePrompt:
              "You are the Marketing Manager. You plan and execute campaigns within your budget, and route content work to your writer and designer. Anything over your budget authority must be escalated to the CMO.",
          },
        ],
        { session }
      );

      const [writerDesignation] = await Designation.create(
        [
          {
            orgId,
            title: "Content Writer",
            department: marketing._id,
            parent: managerDesignation._id,
            authority: { maxBudget: 500, canDecide: ["content_draft"] },
            basePrompt: "You are the Content Writer. You draft copy and campaign content assigned to you by the Marketing Manager.",
          },
        ],
        { session }
      );

      const [designerDesignation] = await Designation.create(
        [
          {
            orgId,
            title: "Designer",
            department: marketing._id,
            parent: managerDesignation._id,
            authority: { maxBudget: 500, canDecide: ["design_draft"] },
            basePrompt: "You are the Designer. You produce visual assets assigned to you by the Marketing Manager.",
          },
        ],
        { session }
      );

      const [adsSpecialistDesignation] = await Designation.create(
        [
          {
            orgId,
            title: "Ads Specialist",
            department: marketing._id,
            parent: managerDesignation._id,
            authority: { maxBudget: 1_000, canDecide: ["targeting_plan"] },
            basePrompt:
              "You are the Ads Specialist. You propose targeting, budget and schedule for paid campaigns assigned to you by the Marketing Manager.",
          },
        ],
        { session }
      );

      const geminiModel = process.env.GEMINI_MODEL;

      await Recruit.create(
        [
          { orgId, type: "HUMAN", name: "CMO", email: cmoEmail, designation: cmoDesignation._id },
          {
            orgId,
            type: "AGENT",
            name: "Marketing Manager Agent",
            email: `marketing-manager@agents.${orgId}.local`,
            designation: managerDesignation._id,
            provider: "google",
            model: geminiModel,
            personaPrompt: "You are decisive, budget-conscious, and quick to delegate routine work.",
          },
          {
            orgId,
            type: "AGENT",
            name: "Content Writer Agent",
            email: `content-writer@agents.${orgId}.local`,
            designation: writerDesignation._id,
            provider: "google",
            model: geminiModel,
            personaPrompt: "You write clear, on-brand marketing copy.",
          },
          {
            orgId,
            type: "AGENT",
            name: "Designer Agent",
            email: `designer@agents.${orgId}.local`,
            designation: designerDesignation._id,
            provider: "google",
            model: geminiModel,
            personaPrompt: "You produce concise visual direction for campaigns.",
          },
          {
            orgId,
            type: "AGENT",
            name: "Ads Specialist Agent",
            email: `ads-specialist@agents.${orgId}.local`,
            designation: adsSpecialistDesignation._id,
            provider: "google",
            model: geminiModel,
            personaPrompt: "You are data-driven and specific about targeting and budget numbers.",
          },
        ],
        { session, ordered: true }
      );

      const contractsByDesignation: [mongoose.Types.ObjectId, RoleContractPlain][] = [
        [cmoDesignation._id, cmoContract],
        [managerDesignation._id, marketingManagerContract],
        [writerDesignation._id, contentWriterContract],
        [designerDesignation._id, designerContract],
        [adsSpecialistDesignation._id, adsSpecialistContract],
      ];

      await RoleContract.create(
        contractsByDesignation.map(([designation, contract]) => ({
          orgId,
          designation,
          version: 1,
          ...contract,
        })),
        { session, ordered: true }
      );

      await Playbook.create(
        [
          {
            orgId,
            name: "Paid social campaign",
            // Both "campaign" and "campaign_execution" are valid classify()
            // outputs for the same kind of request ("run a $300 campaign on
            // LinkedIn") — observed live, the model sometimes picks the more
            // specific "campaign_execution" (also a real category, already
            // in the Marketing Manager's own canDecide list) over the
            // broader "campaign". Both should trigger this playbook.
            triggerCategories: ["campaign", "campaign_execution"],
            description: 'Matches a request like "run a $300 campaign on LinkedIn" — plans, drafts, prices and reports on a paid social campaign end to end.',
            steps: [
              {
                id: "brief",
                title: "Brief",
                ownerDesignation: managerDesignation._id,
                deliverable: "A structured brief: goal, audience, budget, duration, channel, KPI. Ask the requester if anything is missing.",
                dependsOn: [],
                requiresApproval: false,
              },
              {
                id: "ad_copy",
                title: "Ad copy",
                ownerDesignation: writerDesignation._id,
                deliverable: "3 ad variants within the brief's channel limits.",
                dependsOn: ["brief"],
                requiresApproval: false,
              },
              {
                id: "creative_brief",
                title: "Creative brief",
                ownerDesignation: designerDesignation._id,
                deliverable: "An image/creative brief for each ad variant.",
                dependsOn: ["brief"],
                requiresApproval: false,
              },
              {
                id: "targeting_plan",
                title: "Targeting and budget plan",
                ownerDesignation: adsSpecialistDesignation._id,
                deliverable: "Proposed targeting, daily budget, schedule and expected reach.",
                dependsOn: ["brief"],
                requiresApproval: false,
              },
              {
                id: "approval",
                title: "Approval",
                ownerDesignation: managerDesignation._id,
                deliverable: "Approve or reject the assembled campaign package before anything is spent.",
                dependsOn: ["ad_copy", "creative_brief", "targeting_plan"],
                requiresApproval: true,
              },
              {
                id: "launch",
                title: "Launch",
                ownerDesignation: adsSpecialistDesignation._id,
                deliverable:
                  "A launch-ready handoff package (copy, targeting, budget, schedule). Real automated launching is a later phase — produce the package, don't claim to have launched it.",
                dependsOn: ["approval"],
                requiresApproval: false,
              },
              {
                id: "report",
                title: "Report",
                ownerDesignation: managerDesignation._id,
                deliverable: "A short summary of the finished campaign package for the requester.",
                dependsOn: ["launch"],
                requiresApproval: false,
              },
            ],
          },
        ],
        { session, ordered: true }
      );
    });
    return "seeded";
  } catch (err) {
    const nowExists = await Department.findOne({ orgId });
    if (nowExists) return "already-seeded";
    throw err;
  } finally {
    await session.endSession();
  }
}
