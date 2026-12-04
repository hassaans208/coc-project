import type { HydratedDocument } from "mongoose";
import { Task } from "../models/index.js";
import type { TaskDoc } from "../models/Task.js";
import type { TaskEventDoc } from "../models/TaskEvent.js";
import type { OrchestratorEmitter } from "../orchestrator/emitter.js";
import { getVisibleRecruitIdsForTask } from "../orchestrator/visibility.js";

/** Structurally what both Socket.IO's `io` and `@socket.io/redis-emitter`'s `Emitter` provide — enough to build an OrchestratorEmitter from either. */
export interface RoomEmitter {
  to(rooms: string[]): { emit(event: string, payload: unknown): void };
}

function targetRooms(orgId: string, recruitIds: string[]): string[] {
  return [`org:${orgId}:admins`, ...recruitIds.map((id) => `org:${orgId}:recruit:${id}`)];
}

/**
 * Shared between the API process (wrapping its real Socket.IO `io`
 * instance) and the worker process (wrapping a Redis-backed `Emitter` that
 * publishes to the API's `io` across the process boundary via
 * `@socket.io/redis-adapter`) — same room-targeting logic either way, only
 * the thing doing the actual emitting differs.
 */
export function createOrchestratorEmitter(roomEmitter: RoomEmitter): OrchestratorEmitter {
  return {
    async taskUpdated(task: HydratedDocument<TaskDoc>) {
      const orgId = task.orgId;
      const payload = task.toObject();
      const recruitIds = await getVisibleRecruitIdsForTask(orgId, task._id, task.createdBy, task.currentAssignee);
      roomEmitter.to(targetRooms(orgId, recruitIds)).emit("task:updated", payload);
    },
    async taskEvent(event: HydratedDocument<TaskEventDoc>) {
      const orgId = event.orgId;
      const task = await Task.findOne({ _id: event.task, orgId }).select("createdBy currentAssignee");
      const recruitIds = task
        ? await getVisibleRecruitIdsForTask(orgId, event.task, task.createdBy, task.currentAssignee)
        : [event.from?.toString(), event.to?.toString()].filter((id): id is string => Boolean(id));
      roomEmitter.to(targetRooms(orgId, recruitIds)).emit("task:event", event.toObject());
    },
  };
}
