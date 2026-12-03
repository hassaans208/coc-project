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
