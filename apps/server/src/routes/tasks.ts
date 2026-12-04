import type { NextFunction, Response } from "express";
import { Router } from "express";
import { z } from "zod";
import { linkRecruit, requireApiAuth, requireOrg } from "../auth/middleware.js";
import { Playbook, Recruit, Task, TaskEvent } from "../models/index.js";
import { TaskConflictError } from "../orchestrator/errors.js";
import type { OrchestratorEmitter } from "../orchestrator/emitter.js";
import { createTask, resumeFromHuman } from "../orchestrator/run.js";
import { getVisibleTaskIdsForRecruit } from "../orchestrator/visibility.js";

/** Two approvers racing on the same task: the loser's resumeFromHuman throws TaskConflictError, not a generic 500. */
function handleResumeError(err: unknown, res: Response, next: NextFunction): void {
  if (err instanceof TaskConflictError) {
    res.status(409).json({ error: err.message });
    return;
  }
  next(err);
}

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

      const taskIds = await getVisibleTaskIdsForRecruit(orgId, req.recruit!._id.toString());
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

  // Playbook step status for the client's step-list panel. Public to any org
  // member who can see the parent task (not admin-gated) since it's just a
  // read of a task the person already created or is involved in.
  router.get("/:id/playbook", async (req, res, next) => {
    try {
      const orgId = req.orgId!;
      const parentTask = await Task.findOne({ _id: req.params.id, orgId });
      if (!parentTask || !parentTask.playbookId) {
        res.status(404).json({ error: "This task is not running a playbook" });
        return;
      }

      const playbook = await Playbook.findOne({ _id: parentTask.playbookId, orgId });
      if (!playbook) {
        res.status(404).json({ error: "Playbook not found" });
        return;
      }

      const subtasks = await Task.find({ orgId, parentTask: parentTask._id });
      const byStepId = new Map(subtasks.map((t) => [t.playbookStepId, t]));

      const assigneeIds = subtasks.map((t) => t.currentAssignee).filter((id): id is NonNullable<typeof id> => !!id);
      const assignees = await Recruit.find({ orgId, _id: { $in: assigneeIds } });
      const assigneeNameById = new Map(assignees.map((r) => [r._id.toString(), r.name]));

      res.json({
        parentTaskId: parentTask._id.toString(),
        parentStatus: parentTask.status,
        playbookName: playbook.name,
        steps: playbook.steps.map((step) => {
          const subtask = byStepId.get(step.id);
          const payload = (subtask?.payload as { output?: string; awaitingQuestion?: string } | undefined) ?? {};
          return {
            id: step.id,
            title: step.title,
            status: subtask?.status ?? "PENDING",
            requiresApproval: step.requiresApproval,
            dependsOn: step.dependsOn,
            assigneeName: subtask?.currentAssignee ? (assigneeNameById.get(subtask.currentAssignee.toString()) ?? null) : null,
            output: payload.output ?? null,
            awaitingQuestion: payload.awaitingQuestion ?? null,
          };
        }),
      });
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
      handleResumeError(err, res, next);
    }
  });

  router.post("/:id/reject", async (req, res, next) => {
    try {
      const body = decisionSchema.parse(req.body);
      const task = await resumeFromHuman(req.orgId!, req.params.id, { type: "REJECT", ...body }, emitter);
      res.json(task);
    } catch (err) {
      handleResumeError(err, res, next);
    }
  });

  router.post("/:id/answer", async (req, res, next) => {
    try {
      const body = decisionSchema.parse(req.body);
      if (!body.reasoning) {
        res.status(400).json({ error: "reasoning (the answer text) is required" });
        return;
      }
      const task = await resumeFromHuman(req.orgId!, req.params.id, { type: "ANSWER", ...body }, emitter);
      res.json(task);
    } catch (err) {
      handleResumeError(err, res, next);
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
      handleResumeError(err, res, next);
    }
  });

  return router;
}
