import { Router } from "express";
import { linkRecruit, requireAdmin, requireApiAuth, requireOrg } from "../auth/middleware.js";
import { Recruit, Task, TaskEvent } from "../models/index.js";

export function dashboardRouter(): Router {
  const router = Router();
  router.use(requireApiAuth, requireOrg, linkRecruit, requireAdmin);

  router.get("/", async (_req, res, next) => {
    try {
      const [humanCount, agentCount, tasksByStatus, latestEvents] = await Promise.all([
        Recruit.countDocuments({ type: "HUMAN" }),
        Recruit.countDocuments({ type: "AGENT" }),
        Task.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
        TaskEvent.find().sort({ createdAt: -1 }).limit(10),
      ]);

      res.json({
        recruits: { human: humanCount, agent: agentCount },
        tasksByStatus: Object.fromEntries(tasksByStatus.map((t) => [t._id, t.count])),
        latestEvents,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
