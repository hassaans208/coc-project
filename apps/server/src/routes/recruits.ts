import { Router } from "express";
import { z } from "zod";
import { linkRecruit, requireAdmin, requireApiAuth, requireOrg } from "../auth/middleware.js";
import { getDepth } from "../orchestrator/authority.js";
import { toPlainDesignation } from "../orchestrator/converters.js";
import { validateProviderKey } from "../llm/validateKey.js";
import { ApiCredential, Designation, Recruit } from "../models/index.js";
import { encryptSecret } from "../security/crypto.js";

const baseSchema = z.object({
  name: z.string().min(1),
  email: z.string().email(),
  designationId: z.string().min(1),
});

const humanSchema = baseSchema.extend({
  type: z.literal("HUMAN"),
  phone: z.string().optional(),
});

const agentKeySource = z.discriminatedUnion("keySource", [
  z.object({ keySource: z.literal("server") }),
  z.object({ keySource: z.literal("existing"), credentialId: z.string().min(1) }),
  z.object({ keySource: z.literal("new"), label: z.string().min(1), apiKey: z.string().min(1) }),
]);

const agentSchema = baseSchema.extend({
  type: z.literal("AGENT"),
  provider: z.string().min(1),
  model: z.string().min(1),
  personaPrompt: z.string().optional(),
  key: agentKeySource,
});

const createRecruitSchema = z.discriminatedUnion("type", [humanSchema, agentSchema]);

export function recruitsRouter(): Router {
  const router = Router();
  router.use(requireApiAuth, requireOrg, linkRecruit, requireAdmin);

  router.get("/", async (req, res, next) => {
    try {
      const orgId = req.orgId!;
      const { type, department, level } = req.query as { type?: string; department?: string; level?: string };

      const designationDocs = await Designation.find({ orgId });
      const plainDesignations = designationDocs.map(toPlainDesignation);
      const designationFilter: Record<string, unknown> = {};
      if (department) designationFilter.department = department;
      let allowedDesignationIds: string[] | null = null;
      if (department || level !== undefined) {
        allowedDesignationIds = plainDesignations
          .filter((d) => (department ? d.departmentId === department : true))
          .filter((d) => (level !== undefined ? getDepth(d, plainDesignations) === Number(level) : true))
          .map((d) => d.id);
      }

      const recruitFilter: Record<string, unknown> = { orgId };
      if (type) recruitFilter.type = type;
      if (allowedDesignationIds) recruitFilter.designation = { $in: allowedDesignationIds };

      const recruits = await Recruit.find(recruitFilter)
        .populate({ path: "designation", match: { orgId } })
        .sort({ name: 1 });
      res.json(recruits);
    } catch (err) {
      next(err);
    }
  });

  router.post("/", async (req, res, next) => {
    try {
      const orgId = req.orgId!;
      const body = createRecruitSchema.parse(req.body);

      if (body.type === "HUMAN") {
        const recruit = await Recruit.create({
          orgId,
          type: "HUMAN",
          name: body.name,
          email: body.email,
          designation: body.designationId,
          phone: body.phone,
        });
        res.status(201).json(recruit);
        return;
      }

      let credentialId: string | undefined;
      if (body.key.keySource === "existing") {
        const credential = await ApiCredential.findOne({ _id: body.key.credentialId, orgId });
        if (!credential) {
          res.status(404).json({ error: "Credential not found in this organization" });
          return;
        }
        credentialId = credential._id.toString();
      } else if (body.key.keySource === "new") {
        const isValid = await validateProviderKey(body.provider, body.key.apiKey);
        if (!isValid) {
          res.status(422).json({ error: "Key failed provider validation" });
          return;
        }
        const encrypted = encryptSecret(body.key.apiKey);
        const credential = await ApiCredential.create({
          orgId,
          label: body.key.label,
          provider: body.provider,
          encryptedKey: encrypted.encryptedKey,
          iv: encrypted.iv,
          authTag: encrypted.authTag,
          last4: encrypted.last4,
          createdBy: req.recruit!._id,
        });
        credentialId = credential._id.toString();
      }

      const recruit = await Recruit.create({
        orgId,
        type: "AGENT",
        name: body.name,
        email: body.email,
        designation: body.designationId,
        provider: body.provider,
        model: body.model,
        personaPrompt: body.personaPrompt,
        credential: credentialId ?? null,
      });
      res.status(201).json(recruit);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
