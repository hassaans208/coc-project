import { Router } from "express";
import { Queue } from "bullmq";
import { linkRecruit, requireAdmin, requireApiAuth, requireOrg } from "../auth/middleware.js";
import { ORCHESTRATOR_QUEUE_NAME } from "../orchestrator/jobQueue.js";
import { createRedisConnection } from "../redis.js";

interface JobData {
  orgId: string;
  taskId: string;
}

let introspectionQueue: Queue<JobData> | null | undefined;

/**
 * A second Queue instance pointed at the same BullMQ queue the real
 * JobQueue producer/consumer use, purely for read/retry/discard — this is
 * the normal way to build an admin UI for BullMQ (e.g. Bull Board does the
 * same), not something that needs to go through the JobQueue abstraction
 * itself. `undefined` means "not checked yet", `null` means "no REDIS_URL,
 * there's no real queue to introspect" — memoized either way so a dev
 * process without Redis doesn't retry constructing a connection on every
 * request.
 */
function getIntrospectionQueue(): Queue<JobData> | null {
  if (introspectionQueue !== undefined) return introspectionQueue;
  introspectionQueue = process.env.REDIS_URL ? new Queue<JobData>(ORCHESTRATOR_QUEUE_NAME, { connection: createRedisConnection() }) : null;
  return introspectionQueue;
}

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
