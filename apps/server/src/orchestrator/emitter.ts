import type { HydratedDocument } from "mongoose";
import type { TaskDoc } from "../models/Task.js";
import type { TaskEventDoc } from "../models/TaskEvent.js";

export interface OrchestratorEmitter {
  taskUpdated(task: HydratedDocument<TaskDoc>): Promise<void> | void;
  taskEvent(event: HydratedDocument<TaskEventDoc>): Promise<void> | void;
}

export const noopEmitter: OrchestratorEmitter = {
  taskUpdated() {},
  taskEvent() {},
};

let defaultEmitter: OrchestratorEmitter = noopEmitter;

/**
 * Process-level emitter used by job handlers (runClassifyHop/runActHop/
 * runPlaybookAdvance) when they run as a real queued job — there's no
 * request/socket to inherit one from at that point. Set once at startup:
 * the API process sets it to its real Socket.IO emitter (so the inline
 * test/dev queue adapter, which runs handlers in-process, still reaches
 * connected sockets); the worker process sets it to a Redis-emitter-backed
 * one that reaches the API's sockets across the process boundary.
 */
export function setDefaultEmitter(emitter: OrchestratorEmitter): void {
  defaultEmitter = emitter;
}

export function getDefaultEmitter(): OrchestratorEmitter {
  return defaultEmitter;
}
