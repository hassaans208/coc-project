import { clerkClient, verifyToken } from "@clerk/express";
import type { Server as HttpServer } from "node:http";
import { Server, type Socket } from "socket.io";
import { createTask } from "../orchestrator/run.js";
import { Recruit } from "../models/index.js";
import type { OrchestratorEmitter } from "../orchestrator/emitter.js";

declare module "socket.io" {
  interface Socket {
    recruitId?: string;
  }
}

async function resolveRecruitId(clerkUserId: string): Promise<string | null> {
  const byClerkId = await Recruit.findOne({ clerkUserId });
  if (byClerkId) return byClerkId._id.toString();

  const user = await clerkClient.users.getUser(clerkUserId);
  const email = user.emailAddresses.find((e) => e.id === user.primaryEmailAddressId)?.emailAddress;
  if (!email) return null;

  const byEmail = await Recruit.findOne({ email });
  if (!byEmail) return null;

  byEmail.clerkUserId = clerkUserId;
  await byEmail.save();
  return byEmail._id.toString();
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
      const recruitId = await resolveRecruitId(payload.sub);
      if (!recruitId) {
        next(new Error("unauthorized"));
        return;
      }
      socket.recruitId = recruitId;
      next();
    } catch {
      next(new Error("unauthorized"));
    }
  });

  io.on("connection", (socket) => {
    if (socket.recruitId) {
      socket.join(`recruit:${socket.recruitId}`);
    }

    socket.on("room:join", (roomId: string) => {
      socket.join(`room:${roomId}`);
    });

    socket.on("task:create", async (input: { title: string; description: string }, ack?: (res: unknown) => void) => {
      try {
        const task = await createTask(
          { title: input.title, description: input.description, createdBy: socket.recruitId! },
          emitter
        );
        ack?.({ ok: true, taskId: task._id.toString() });
      } catch (err) {
        ack?.({ ok: false, error: (err as Error).message });
      }
    });
  });

  const emitter: OrchestratorEmitter = {
    taskUpdated(task) {
      const payload = task.toObject();
      io.emit("task:updated", payload);
      if (task.currentAssignee) {
        io.to(`recruit:${task.currentAssignee.toString()}`).emit("task:updated", payload);
      }
    },
    taskEvent(event) {
      io.emit("task:event", event.toObject());
    },
  };

  return { io, emitter };
}
