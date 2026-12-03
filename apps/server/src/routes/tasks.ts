import { Router } from "express";
import { z } from "zod";
import { linkRecruit, requireApiAuth, requireOrg } from "../auth/middleware.js";
import { Task, TaskEvent } from "../models/index.js";
import type { OrchestratorEmitter } from "../orchestrator/emitter.js";
import { createTask, resumeFromHuman } from "../orchestrator/run.js";

const createTaskSchema = z.object({
  title: z.string().min(1),
  description: z.string().min(1),
});

const decisionSchema = z.object({
  reasoning: z.string().default(""),
  targetDesignationId: z.string().optional(),
});

/**
 * Task ids visible to this recruit within the org: created by them, currently
 * assigned to them, or they appear as from/to in some event on that task
 * (covers "approved it" and any past hop, not just the current assignment).
 * org:admin bypasses this entirely and sees everything in the org.
 */
async function visibleTaskIds(orgId: string, recruitId: string): Promise<string[]> {
  const [created, assigned, participant] = await Promise.all([
    Task.distinct("_id", { orgId, createdBy: recruitId }),
    Task.distinct("_id", { orgId, currentAssignee: recruitId }),
    TaskEvent.distinct("task", { orgId, $or: [{ from: recruitId }, { to: recruitId }] }),
  ]);
  return Array.from(new Set([...created, ...assigned, ...participant].map(String)));
}

export function tasksRouter(emitter: OrchestratorEmitter): Router {
  const router = Router();
  router.use(requireApiAuth, requireOrg, linkRecruit);

  router.get("/", async (req, res, next) => {
    try {
      const orgId = req.orgId!;
      const mine = req.query.mine === "true";
      const filter = mine ? { orgId, currentAssignee: req.recruit!._id } : { orgId };
      const tasks = await Task.find(filter).sort({ updatedAt: -1 }).limit(100);
      res.json(tasks);
    } catch (err) {
      next(err);
    }
  });

  // Backfill for the live chat/timeline feed, which otherwise only has
  // events received over the socket since connecting — a full page reload
  // would show an empty feed without this. Within-org visibility applies:
  // org:admin sees everything, everyone else only sees their own tasks.
  router.get("/recent-events", async (req, res, next) => {
    try {
      const orgId = req.orgId!;
      const limit = Math.min(Number(req.query.limit) || 200, 500);

      if (req.orgRole === "org:admin") {
        const events = await TaskEvent.find({ orgId }).sort({ createdAt: -1 }).limit(limit);
        res.json(events);
        return;
      }

      const taskIds = await visibleTaskIds(orgId, req.recruit!._id.toString());
      const events = await TaskEvent.find({ orgId, task: { $in: taskIds } })
        .sort({ createdAt: -1 })
        .limit(limit);
      res.json(events);
    } catch (err) {
      next(err);
    }
  });

  router.get("/:id/events", async (req, res, next) => {
    try {
      const events = await TaskEvent.find({ orgId: req.orgId, task: req.params.id }).sort({ createdAt: 1 });
      res.json(events);
    } catch (err) {
      next(err);
    }
  });

  router.get("/:id", async (req, res, next) => {
    try {
      const task = await Task.findOne({ _id: req.params.id, orgId: req.orgId });
      if (!task) {
        res.status(404).json({ error: "Not found" });
        return;
      }
      const events = await TaskEvent.find({ orgId: req.orgId, task: task._id }).sort({ createdAt: 1 });
      res.json({ task, events });
    } catch (err) {
      next(err);
    }
  });

  router.post("/", async (req, res, next) => {
    try {
      const body = createTaskSchema.parse(req.body);
      const task = await createTask({ ...body, orgId: req.orgId!, createdBy: req.recruit!._id.toString() }, emitter);
      res.status(201).json(task);
    } catch (err) {
      next(err);
    }
  });

  router.post("/:id/approve", async (req, res, next) => {
    try {
      const body = decisionSchema.parse(req.body);
      const task = await resumeFromHuman(req.orgId!, req.params.id, { type: "APPROVE", ...body }, emitter);
      res.json(task);
    } catch (err) {
      next(err);
    }
  });

  router.post("/:id/reject", async (req, res, next) => {
    try {
      const body = decisionSchema.parse(req.body);
      const task = await resumeFromHuman(req.orgId!, req.params.id, { type: "REJECT", ...body }, emitter);
      res.json(task);
    } catch (err) {
      next(err);
    }
  });

  router.post("/:id/delegate", async (req, res, next) => {
    try {
      const body = decisionSchema.parse(req.body);
      if (!body.targetDesignationId) {
        res.status(400).json({ error: "targetDesignationId is required" });
        return;
      }
      const task = await resumeFromHuman(req.orgId!, req.params.id, { type: "DELEGATE", ...body }, emitter);
      res.json(task);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
