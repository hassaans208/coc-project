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

export function tasksRouter(emitter: OrchestratorEmitter): Router {
  const router = Router();
  router.use(requireApiAuth, requireOrg, linkRecruit);

  router.get("/", async (req, res, next) => {
    try {
      const mine = req.query.mine === "true";
      const filter = mine ? { currentAssignee: req.recruit!._id } : {};
      const tasks = await Task.find(filter).sort({ updatedAt: -1 }).limit(100);
      res.json(tasks);
    } catch (err) {
      next(err);
    }
  });

  // Backfill for the live chat/timeline feed, which otherwise only has
  // events received over the socket since connecting — a full page reload
  // would show an empty feed without this.
  router.get("/recent-events", async (req, res, next) => {
    try {
      const limit = Math.min(Number(req.query.limit) || 200, 500);
      const events = await TaskEvent.find().sort({ createdAt: -1 }).limit(limit);
      res.json(events);
    } catch (err) {
      next(err);
    }
  });

  router.get("/:id/events", async (req, res, next) => {
    try {
      const events = await TaskEvent.find({ task: req.params.id }).sort({ createdAt: 1 });
      res.json(events);
    } catch (err) {
      next(err);
    }
  });

  router.get("/:id", async (req, res, next) => {
    try {
      const task = await Task.findById(req.params.id);
      if (!task) {
        res.status(404).json({ error: "Not found" });
        return;
      }
      const events = await TaskEvent.find({ task: task._id }).sort({ createdAt: 1 });
      res.json({ task, events });
    } catch (err) {
      next(err);
    }
  });

  router.post("/", async (req, res, next) => {
    try {
      const body = createTaskSchema.parse(req.body);
      const task = await createTask({ ...body, createdBy: req.recruit!._id.toString() }, emitter);
      res.status(201).json(task);
    } catch (err) {
      next(err);
    }
  });

  router.post("/:id/approve", async (req, res, next) => {
    try {
      const body = decisionSchema.parse(req.body);
      const task = await resumeFromHuman(req.params.id, { type: "APPROVE", ...body }, emitter);
      res.json(task);
    } catch (err) {
      next(err);
    }
  });

  router.post("/:id/reject", async (req, res, next) => {
    try {
      const body = decisionSchema.parse(req.body);
      const task = await resumeFromHuman(req.params.id, { type: "REJECT", ...body }, emitter);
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
      const task = await resumeFromHuman(req.params.id, { type: "DELEGATE", ...body }, emitter);
      res.json(task);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
