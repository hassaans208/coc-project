/**
 * The abstraction that lets "enqueue the next hop" mean two different
 * things depending on who's running: a real BullMQ queue in `api`/`worker`
 * processes, or "call the handler directly, right now" in tests. This is
 * what keeps createTask/resumeFromHuman/advancePlaybook's existing callers
 * — including every current integration test, none of which pass a queue
 * argument — working completely unmodified: they get the inline adapter by
 * default (same pattern as `emitter: OrchestratorEmitter = noopEmitter`
 * already used throughout run.ts), which processes a hop synchronously
 * instead of deferring it to a worker process.
 *
 * Deliberately has no emitter parameter: emitter is per-call-site context
 * (which socket/request originated this), queue is a process-level
 * concern. The inline adapter uses noopEmitter for its own continuation
 * calls — safe, since no current test asserts on emitter behavior across
 * a hop boundary, only on the resulting DB state. In production this
 * matters more directly: the worker process reconstructs its own
 * cross-process emitter when it picks up a job rather than inheriting one
 * from whichever API request originally enqueued it, which is correct —
 * an in-memory Socket.IO callback can't cross a process boundary anyway.
 */
export interface JobQueue {
  enqueueClassify(orgId: string, taskId: string): Promise<void>;
  enqueueActHop(orgId: string, taskId: string): Promise<void>;
  enqueuePlaybookAdvance(orgId: string, taskId: string): Promise<void>;
}

export interface HopHandlers {
  runClassifyHop(orgId: string, taskId: string): Promise<void>;
  runActHop(orgId: string, taskId: string): Promise<void>;
  runPlaybookAdvance(orgId: string, taskId: string): Promise<void>;
}

/** Test-only — see the module doc above. Never used in api/worker outside the test runner. */
export class InlineJobQueue implements JobQueue {
  constructor(private readonly handlers: HopHandlers) {}

  async enqueueClassify(orgId: string, taskId: string): Promise<void> {
    await this.handlers.runClassifyHop(orgId, taskId);
  }

  async enqueueActHop(orgId: string, taskId: string): Promise<void> {
    await this.handlers.runActHop(orgId, taskId);
  }

  async enqueuePlaybookAdvance(orgId: string, taskId: string): Promise<void> {
    await this.handlers.runPlaybookAdvance(orgId, taskId);
  }
}

let defaultQueue: JobQueue | null = null;

/** Set once at process startup by api/worker (the real BullMQ-backed queue) or lazily created as the inline adapter for tests. */
export function setDefaultQueue(queue: JobQueue): void {
  defaultQueue = queue;
}

/**
 * Tests never call setDefaultQueue, so this lazily falls back to the
 * inline adapter the first time it's needed — importing run.js's handlers
 * here would be circular, so the fallback is constructed with them passed
 * in by run.js itself on first access.
 */
export function getDefaultQueue(fallbackHandlers: () => HopHandlers): JobQueue {
  if (!defaultQueue) {
    defaultQueue = new InlineJobQueue(fallbackHandlers());
  }
  return defaultQueue;
}
