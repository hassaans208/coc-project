import { Router } from "express";
import { z } from "zod";
import { linkRecruit, requireAdmin, requireApiAuth, requireOrg } from "../auth/middleware.js";
import { compileSystemPrompt } from "../orchestrator/compileSystemPrompt.js";
import { createContractVersion, getPositionContext, listContractVersions } from "../orchestrator/roleContracts.js";

const responsibilitySchema = z.object({ what: z.string().min(1), how: z.string().min(1) });
const deliverableSchema = z.object({
  name: z.string().min(1),
  description: z.string().min(1),
  outputSchema: z.unknown().refine((v) => v !== undefined, "outputSchema is required"),
});
const exampleSchema = z.object({
  input: z.string().min(1),
  goodOutput: z.string().min(1),
  badOutput: z.string().min(1),
  why: z.string().min(1),
});

const contractBodySchema = z.object({
  mission: z.string().min(1),
  responsibilities: z.array(responsibilitySchema),
  outOfScope: z.array(z.string()),
  inputs: z.array(z.string()),
  deliverables: z.array(deliverableSchema),
  allowedTools: z.array(z.string()),
  authority: z.object({ maxBudget: z.number(), canDecide: z.array(z.string()) }),
  escalateWhen: z.array(z.string()),
  askWhen: z.array(z.string()),
  definitionOfDone: z.array(z.string()),
  style: z.string(),
  examples: z.array(exampleSchema),
});

const previewTaskSample = {
  title: "Sample task",
  description: "A representative task used only to render the preview — not a real one.",
  category: "sample_category",
  estimatedBudget: 0,
  approved: false,
};

export function roleContractsRouter(): Router {
  const router = Router();
  router.use(requireApiAuth, requireOrg, linkRecruit, requireAdmin);

  router.get("/:designationId/versions", async (req, res, next) => {
    try {
      res.json(await listContractVersions(req.orgId!, req.params.designationId));
    } catch (err) {
      next(err);
    }
  });

  router.post("/:designationId/preview", async (req, res, next) => {
    try {
      const contract = contractBodySchema.parse(req.body);
      const position = await getPositionContext(req.orgId!, req.params.designationId);
      res.json({ prompt: compileSystemPrompt(contract, position, previewTaskSample) });
    } catch (err) {
      next(err);
    }
  });

  router.post("/:designationId/versions", async (req, res, next) => {
    try {
      const contract = contractBodySchema.parse(req.body);
      const created = await createContractVersion(req.orgId!, req.params.designationId, contract);
      res.status(201).json(created);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
