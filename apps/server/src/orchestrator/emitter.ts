import type { HydratedDocument } from "mongoose";
import type { TaskDoc } from "../models/Task.js";
import type { TaskEventDoc } from "../models/TaskEvent.js";

export interface OrchestratorEmitter {
  taskUpdated(task: HydratedDocument<TaskDoc>): void;
  taskEvent(event: HydratedDocument<TaskEventDoc>): void;
}

export const noopEmitter: OrchestratorEmitter = {
  taskUpdated() {},
  taskEvent() {},
};
