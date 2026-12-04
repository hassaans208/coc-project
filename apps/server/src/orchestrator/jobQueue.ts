import { Queue, Worker, type ConnectionOptions, type Job } from "bullmq";
import { context, propagation, trace, SpanStatusCode } from "@opentelemetry/api";
import { createRedisConnection } from "../redis.js";
import { tracer } from "../tracing.js";
import { logger } from "../logger.js";

/**
 * The abstraction that lets "enqueue the next hop" mean two different
 * things depending on who's running: a real BullMQ queue in `api`/`worker`
 * processes, or "call the handler directly, right now" in tests. This is
 * what keeps createTask/resumeFromHuman/runPlaybookAdvance's existing
 * callers — including every current integration test, none of which pass a
 * queue argument — working completely unmodified: they get the inline
 * adapter by default (same pattern as `emitter: OrchestratorEmitter =
 * noopEmitter` already used throughout run.ts), which processes a hop
 * synchronously instead of deferring it to a worker process.
 *
 * Deliberately has no emitter parameter: emitter is per-call-site context
 * (which socket/request originated this), queue is a process-level
 * concern. The inline adapter's handlers fall back to the process-level
 * default emitter (see emitter.ts) for their own continuation calls — safe,
 * since no current test asserts on emitter behavior across a hop boundary,
 * only on the resulting DB state. In production this matters more
 * directly: the worker process sets the default emitter to its own
 * cross-process one at startup rather than inheriting one from whichever
 * API request originally enqueued the job — an in-memory Socket.IO
 * callback can't cross a process boundary anyway.
 */
export interface JobQueue {
  enqueueClassify(orgId: string, taskId: string): Promise<void>;
  enqueueActHop(orgId: string, taskId: string): Promise<void>;
  enqueuePlaybookAdvance(orgId: string, taskId: string): Promise<void>;
  enqueuePlaybookStepResume(orgId: string, subtaskId: string): Promise<void>;
}

export interface HopHandlers {
  runClassifyHop(orgId: string, taskId: string): Promise<void>;
  runActHop(orgId: string, taskId: string): Promise<void>;
  runPlaybookAdvance(orgId: string, taskId: string): Promise<void>;
  runPlaybookStepResume(orgId: string, subtaskId: string): Promise<void>;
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

  async enqueuePlaybookStepResume(orgId: string, subtaskId: string): Promise<void> {
    await this.handlers.runPlaybookStepResume(orgId, subtaskId);
  }
}

export const ORCHESTRATOR_QUEUE_NAME = "orchestrator";

type JobName = "classify" | "act" | "playbookAdvance" | "playbookStepResume";

interface JobData {
  orgId: string;
  taskId: string;
  /** W3C trace context, injected at enqueue time — lets the worker's job span nest under whatever span was active when this was enqueued (createTask's root span, or the previous hop's own job span), even across the process boundary. */
  traceparent?: string;
  tracestate?: string;
}

/** Captures the currently-active span's context into a plain object BullMQ can store as job data. */
function injectTraceContext(data: JobData): JobData {
  propagation.inject(context.active(), data);
  return data;
}

const DEFAULT_JOB_OPTIONS = {
  attempts: 5,
  backoff: { type: "exponential" as const, delay: 2000 },
  removeOnComplete: { age: 24 * 60 * 60, count: 1000 },
  // Failed jobs are left for the "Failed jobs" admin page (Retry/Discard) —
  // never auto-removed.
  removeOnFail: false,
};

/**
 * Real, Redis-backed queue — used by the `api` process to enqueue, by the
 * `worker` process (via createOrchestratorWorker below) to consume. One
 * BullMQ queue for all orchestrator work, jobs distinguished by name; a
 * separate queue per hop type would buy nothing today since they all share
 * the same retry/concurrency needs and the admin page wants one failed-jobs
 * list, not four.
 */
export class BullMqJobQueue implements JobQueue {
  private readonly queue: Queue<JobData, void, JobName>;

  constructor(connection: ConnectionOptions = createRedisConnection()) {
    this.queue = new Queue<JobData, void, JobName>(ORCHESTRATOR_QUEUE_NAME, { connection });
  }

  async enqueueClassify(orgId: string, taskId: string): Promise<void> {
    await this.queue.add("classify", injectTraceContext({ orgId, taskId }), DEFAULT_JOB_OPTIONS);
  }

  async enqueueActHop(orgId: string, taskId: string): Promise<void> {
    await this.queue.add("act", injectTraceContext({ orgId, taskId }), DEFAULT_JOB_OPTIONS);
  }

  async enqueuePlaybookAdvance(orgId: string, taskId: string): Promise<void> {
    await this.queue.add("playbookAdvance", injectTraceContext({ orgId, taskId }), DEFAULT_JOB_OPTIONS);
  }

  async enqueuePlaybookStepResume(orgId: string, subtaskId: string): Promise<void> {
    await this.queue.add("playbookStepResume", injectTraceContext({ orgId, taskId: subtaskId }), DEFAULT_JOB_OPTIONS);
  }

  async close(): Promise<void> {
    await this.queue.close();
  }
}

async function runHandlerForJob(handlers: HopHandlers, job: Job<JobData, void, JobName>): Promise<void> {
  const { orgId, taskId } = job.data;
  switch (job.name) {
    case "classify":
      return handlers.runClassifyHop(orgId, taskId);
    case "act":
      return handlers.runActHop(orgId, taskId);
    case "playbookAdvance":
      return handlers.runPlaybookAdvance(orgId, taskId);
    case "playbookStepResume":
      return handlers.runPlaybookStepResume(orgId, taskId);
  }
}

/**
 * The worker process's consumer side — pulls jobs off the same queue
 * BullMqJobQueue adds to and dispatches by name to the matching handler.
 * Concurrency of 5: these are I/O-bound (LLM calls, Mongo), not CPU-bound,
 * so running several at once is safe — each job only ever touches the one
 * task/subtask its data names.
 */
export function createOrchestratorWorker(handlers: HopHandlers, connection: ConnectionOptions = createRedisConnection()): Worker<JobData, void, JobName> {
  return new Worker<JobData, void, JobName>(
    ORCHESTRATOR_QUEUE_NAME,
    async (job: Job<JobData, void, JobName>) => {
      // Extracted parent context (the span active wherever this job was
      // enqueued — createTask's root span, or the previous hop's own job
      // span) lets this job's span nest under it even across the process
      // boundary, instead of starting a disconnected new trace.
      const parentContext = propagation.extract(context.active(), job.data);
      const span = tracer.startSpan(`job.${job.name}`, { attributes: { "job.id": job.id ?? "", orgId: job.data.orgId, taskId: job.data.taskId } }, parentContext);
      try {
        await context.with(trace.setSpan(parentContext, span), async () => {
          // Logged inside the active span's context (unlike the BullMQ
          // completed/failed event listeners in apps/worker, which fire
          // after this callback returns and so run outside it) — this is
          // the log line that actually carries the same trace id as the
          // API's "task created" line for this task.
          logger.info({ jobId: job.id, jobName: job.name, orgId: job.data.orgId, taskId: job.data.taskId }, "job started");
          await runHandlerForJob(handlers, job);
        });
      } catch (err) {
        span.recordException(err as Error);
        span.setStatus({ code: SpanStatusCode.ERROR, message: (err as Error).message });
        throw err;
      } finally {
        span.end();
      }
    },
    { connection, concurrency: 5 }
  );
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

let introspectionQueue: Queue<JobData> | null | undefined;

/**
 * A second Queue instance pointed at the same BullMQ queue the real
 * JobQueue producer/consumer use, purely for reading (the admin "Failed
 * jobs" page, the /metrics endpoint's queue-depth/failed-job-count gauges)
 * — the normal way to build tooling around a BullMQ queue (e.g. Bull Board
 * does the same), not something that needs to go through the JobQueue
 * abstraction itself. `undefined` means "not checked yet", `null` means
 * "no REDIS_URL, there's no real queue to introspect" — memoized either
 * way so a dev process without Redis doesn't retry constructing a
 * connection on every request.
 */
export function getIntrospectionQueue(): Queue<JobData> | null {
  if (introspectionQueue !== undefined) return introspectionQueue;
  introspectionQueue = process.env.REDIS_URL ? new Queue<JobData>(ORCHESTRATOR_QUEUE_NAME, { connection: createRedisConnection() }) : null;
  return introspectionQueue;
}
