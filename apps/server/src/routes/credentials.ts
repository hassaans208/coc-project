import { Router } from "express";
import { z } from "zod";
import { linkRecruit, requireAdmin, requireApiAuth, requireOrg } from "../auth/middleware.js";
import { validateProviderKey } from "../llm/validateKey.js";
import { ApiCredential, Recruit } from "../models/index.js";
import { encryptSecret } from "../security/crypto.js";

const createSchema = z.object({
  label: z.string().min(1),
  provider: z.string().min(1),
  apiKey: z.string().min(1),
});

export function credentialsRouter(): Router {
  const router = Router();
  router.use(requireApiAuth, requireOrg, linkRecruit, requireAdmin);

  router.get("/", async (req, res, next) => {
    try {
      const orgId = req.orgId!;
      const credentials = await ApiCredential.find({ orgId }).sort({ createdAt: -1 });
      const usageCounts = await Recruit.aggregate([
        { $match: { orgId, credential: { $ne: null } } },
        { $group: { _id: "$credential", count: { $sum: 1 } } },
      ]);
      const usageById = new Map(usageCounts.map((u) => [u._id.toString(), u.count]));

      res.json(
        credentials.map((c) => ({
          id: c._id,
          label: c.label,
          provider: c.provider,
          last4: c.last4,
          createdAt: c.createdAt,
          agentsUsing: usageById.get(c._id.toString()) ?? 0,
        }))
      );
    } catch (err) {
      next(err);
    }
  });

  router.post("/", async (req, res, next) => {
    try {
      const orgId = req.orgId!;
      const body = createSchema.parse(req.body);
      const isValid = await validateProviderKey(body.provider, body.apiKey);
      if (!isValid) {
        res.status(422).json({ error: "Key failed provider validation" });
        return;
      }

      const encrypted = encryptSecret(body.apiKey);
      const credential = await ApiCredential.create({
        orgId,
        label: body.label,
        provider: body.provider,
        encryptedKey: encrypted.encryptedKey,
        iv: encrypted.iv,
        authTag: encrypted.authTag,
        last4: encrypted.last4,
        createdBy: req.recruit!._id,
      });

      res.status(201).json({
        id: credential._id,
        label: credential.label,
        provider: credential.provider,
        last4: credential.last4,
        createdAt: credential.createdAt,
      });
    } catch (err) {
      next(err);
    }
  });

  router.delete("/:id", async (req, res, next) => {
    try {
      const orgId = req.orgId!;
      const inUse = await Recruit.countDocuments({ orgId, credential: req.params.id });
      if (inUse > 0) {
        res.status(409).json({ error: `Credential is in use by ${inUse} recruit(s)` });
        return;
      }
      await ApiCredential.findOneAndDelete({ _id: req.params.id, orgId });
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  return router;
}
