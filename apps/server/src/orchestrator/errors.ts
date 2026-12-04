/** Thrown when a task was concurrently modified by another request between load and save — the route layer maps this to 409. */
export class TaskConflictError extends Error {
  constructor(message = "This task was already handled by someone else — refresh and try again") {
    super(message);
    this.name = "TaskConflictError";
  }
}
