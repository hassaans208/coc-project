import { Router } from "express";
import { linkRecruit, requireAdmin, requireApiAuth, requireOrg } from "../auth/middleware.js";
import { getIntrospectionQueue } from "../orchestrator/jobQueue.js";

export function jobsRouter(): Router {
  const router = Router();
  router.use(requireApiAuth, requireOrg, linkRecruit, requireAdmin);

  router.get("/failed", async (req, res, next) => {
    try {
      const queue = getIntrospectionQueue();
      if (!queue) {
        res.json([]);
        return;
      }
      // BullMQ has no server-side filter by arbitrary job data, so this
      // over-fetches across every org and filters here — fine at today's
      // scale (one queue, one deployment), same tradeoff the admin page
      // itself already accepts by being an introspection tool, not a
      // high-traffic endpoint.
      const failed = await queue.getJobs(["failed"], 0, 200);
      const mine = failed
        .filter((job) => job.data.orgId === req.orgId)
        .map((job) => ({
          id: job.id,
          name: job.name,
          taskId: job.data.taskId,
          failedReason: job.failedReason ?? null,
          attemptsMade: job.attemptsMade,
          timestamp: job.timestamp,
        }));
      res.json(mine);
    } catch (err) {
      next(err);
    }
  });

  router.post("/:id/retry", async (req, res, next) => {
    try {
      const queue = getIntrospectionQueue();
      const job = queue ? await queue.getJob(req.params.id) : null;
      // Same cross-tenant check every other route makes via orgScopePlugin
      // — BullMQ jobs aren't Mongoose documents, so this has to be explicit:
      // an admin from org A must not be able to retry/discard org B's job.
      if (!job || job.data.orgId !== req.orgId) {
        res.status(404).json({ error: "Job not found" });
        return;
      }
      await job.retry("failed");
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  router.post("/:id/discard", async (req, res, next) => {
    try {
      const queue = getIntrospectionQueue();
      const job = queue ? await queue.getJob(req.params.id) : null;
      if (!job || job.data.orgId !== req.orgId) {
        res.status(404).json({ error: "Job not found" });
        return;
      }
      await job.remove();
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  return router;
}
