import { clerkClient, verifyToken } from "@clerk/express";
import type { Server as HttpServer } from "node:http";
import type { Types } from "mongoose";
import { Server, type Socket } from "socket.io";
import { createTask } from "../orchestrator/run.js";
import { Recruit, Task, TaskEvent } from "../models/index.js";
import type { OrchestratorEmitter } from "../orchestrator/emitter.js";

declare module "socket.io" {
  interface Socket {
    recruitId?: string;
    orgId?: string;
    orgRole?: string;
  }
}

async function resolveRecruitId(orgId: string, clerkUserId: string): Promise<string | null> {
  const byClerkId = await Recruit.findOne({ orgId, clerkUserId });
  if (byClerkId) return byClerkId._id.toString();

  const user = await clerkClient.users.getUser(clerkUserId);
  const email = user.emailAddresses.find((e) => e.id === user.primaryEmailAddressId)?.emailAddress;
  if (!email) return null;

  const byEmail = await Recruit.findOne({ orgId, email });
  if (!byEmail) return null;

  byEmail.clerkUserId = clerkUserId;
  await byEmail.save();
  return byEmail._id.toString();
}

/**
 * Same within-org visibility rule as GET /api/tasks/recent-events: the task's
 * creator, its current assignee, and anyone who has ever appeared as from/to
 * in one of its events (covers "approved it" and any past hop).
 */
async function visibleRecruitIds(
  orgId: string,
  taskId: Types.ObjectId,
  createdBy: Types.ObjectId,
  currentAssignee: Types.ObjectId | null
): Promise<string[]> {
  const events = await TaskEvent.find({ orgId, task: taskId }).select("from to");
  const ids = new Set<string>([createdBy.toString()]);
  if (currentAssignee) ids.add(currentAssignee.toString());
  for (const event of events) {
    if (event.from) ids.add(event.from.toString());
    if (event.to) ids.add(event.to.toString());
  }
  return Array.from(ids);
}

function targetRooms(orgId: string, recruitIds: string[]): string[] {
  return [`org:${orgId}:admins`, ...recruitIds.map((id) => `org:${orgId}:recruit:${id}`)];
}

export function createSocketServer(httpServer: HttpServer): { io: Server; emitter: OrchestratorEmitter } {
  const io = new Server(httpServer, {
    cors: { origin: process.env.CLIENT_ORIGIN ?? "http://localhost:5173" },
  });

  io.use(async (socket: Socket, next) => {
    const token = socket.handshake.auth?.token as string | undefined;
    if (!token) {
      next(new Error("unauthorized"));
      return;
    }
    try {
      const secretKey = process.env.CLERK_SECRET_KEY;
      if (!secretKey) throw new Error("CLERK_SECRET_KEY is not set");
      const payload = await verifyToken(token, { secretKey });
      const orgId = (payload as { org_id?: string }).org_id;
      if (!orgId) {
        next(new Error("no active organization"));
        return;
      }
      const recruitId = await resolveRecruitId(orgId, payload.sub);
      if (!recruitId) {
        next(new Error("unauthorized"));
        return;
      }
      socket.recruitId = recruitId;
      socket.orgId = orgId;
      socket.orgRole = (payload as { org_role?: string }).org_role;
      next();
    } catch {
      next(new Error("unauthorized"));
    }
  });

  io.on("connection", (socket) => {
    if (socket.recruitId && socket.orgId) {
      socket.join(`org:${socket.orgId}:recruit:${socket.recruitId}`);
      if (socket.orgRole === "org:admin") {
        socket.join(`org:${socket.orgId}:admins`);
      }
    }

    socket.on("room:join", (roomId: string) => {
      socket.join(`org:${socket.orgId}:room:${roomId}`);
    });

    socket.on("task:create", async (input: { title: string; description: string }, ack?: (res: unknown) => void) => {
      try {
        const task = await createTask(
          { orgId: socket.orgId!, title: input.title, description: input.description, createdBy: socket.recruitId! },
          emitter
        );
        ack?.({ ok: true, taskId: task._id.toString() });
      } catch (err) {
        ack?.({ ok: false, error: (err as Error).message });
      }
    });
  });

  const emitter: OrchestratorEmitter = {
    async taskUpdated(task) {
      const orgId = task.orgId;
      const payload = task.toObject();
      const recruitIds = await visibleRecruitIds(orgId, task._id, task.createdBy, task.currentAssignee);
      io.to(targetRooms(orgId, recruitIds)).emit("task:updated", payload);
    },
    async taskEvent(event) {
      const orgId = event.orgId;
      const recruitIds = new Set<string>();
      if (event.from) recruitIds.add(event.from.toString());
      if (event.to) recruitIds.add(event.to.toString());
      // The event's own from/to covers this specific hop; also pull in the
      // task's full visible set so earlier participants (e.g. the original
      // creator, or someone several hops back) still see later events.
      const task = await Task.findOne({ _id: event.task, orgId }).select("createdBy currentAssignee");
      if (task) {
        const fullSet = await visibleRecruitIds(orgId, event.task, task.createdBy, task.currentAssignee);
        for (const id of fullSet) recruitIds.add(id);
      }
      io.to(targetRooms(orgId, Array.from(recruitIds))).emit("task:event", event.toObject());
    },
  };

  return { io, emitter };
}
