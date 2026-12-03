import { clerkClient, verifyToken } from "@clerk/express";
import type { Server as HttpServer } from "node:http";
import { Server, type Socket } from "socket.io";
import { createTask } from "../orchestrator/run.js";
import { Recruit, Task } from "../models/index.js";
import type { OrchestratorEmitter } from "../orchestrator/emitter.js";
import { getVisibleRecruitIdsForTask } from "../orchestrator/visibility.js";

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
 * Clerk's v2 session tokens nest org claims compactly as
 * `{ o: { id, rol, slg } }` instead of the older flat `org_id`/`org_role`
 * fields — @clerk/express's clerkMiddleware()/getAuth() normalize this
 * automatically for HTTP requests, but a raw verifyToken() call (necessary
 * here since there's no Express req/res in a socket handshake) sees the
 * token exactly as issued. Observed directly against a live token during
 * Phase 1 testing — `orgRole` here is bare ("admin"), so it's prefixed to
 * match the "org:admin" convention used everywhere else in this codebase.
 */
function extractOrgClaims(payload: Record<string, unknown>): { orgId: string | undefined; orgRole: string | undefined } {
  const nested = payload.o as { id?: string; rol?: string } | undefined;
  if (nested?.id) {
    return { orgId: nested.id, orgRole: nested.rol ? `org:${nested.rol}` : undefined };
  }
  return {
    orgId: payload.org_id as string | undefined,
    orgRole: payload.org_role as string | undefined,
  };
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
      const { orgId, orgRole } = extractOrgClaims(payload);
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
      socket.orgRole = orgRole;
      next();
    } catch (err) {
      next(new Error(`unauthorized: ${(err as Error).message}`));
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
        ack?.({ ok: true, taskId: task._id.toString(), playbookId: task.playbookId?.toString() ?? null });
      } catch (err) {
        ack?.({ ok: false, error: (err as Error).message });
      }
    });
  });

  const emitter: OrchestratorEmitter = {
    async taskUpdated(task) {
      const orgId = task.orgId;
      const payload = task.toObject();
      const recruitIds = await getVisibleRecruitIdsForTask(orgId, task._id, task.createdBy, task.currentAssignee);
      io.to(targetRooms(orgId, recruitIds)).emit("task:updated", payload);
    },
    async taskEvent(event) {
      const orgId = event.orgId;
      const task = await Task.findOne({ _id: event.task, orgId }).select("createdBy currentAssignee");
      const recruitIds = task
        ? await getVisibleRecruitIdsForTask(orgId, event.task, task.createdBy, task.currentAssignee)
        : [event.from?.toString(), event.to?.toString()].filter((id): id is string => Boolean(id));
      io.to(targetRooms(orgId, recruitIds)).emit("task:event", event.toObject());
    },
  };

  return { io, emitter };
}
