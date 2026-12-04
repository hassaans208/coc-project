import "@chain-of-command/server/bootstrapWorker";
import { createServer } from "node:http";
import { Queue, Worker } from "bullmq";
import { Emitter as RedisEmitter } from "@socket.io/redis-emitter";
import { connectDb } from "@chain-of-command/server/db";
import { createRedisConnection } from "@chain-of-command/server/redis";
import { BullMqJobQueue, createOrchestratorWorker, setDefaultQueue } from "@chain-of-command/server/orchestrator/jobQueue";
import { setDefaultEmitter } from "@chain-of-command/server/orchestrator/emitter";
import { createOrchestratorEmitter } from "@chain-of-command/server/sockets/orchestratorEmitter";
import { runActHop, runClassifyHop } from "@chain-of-command/server/orchestrator/run";
import { runPlaybookAdvance, runPlaybookStepResume } from "@chain-of-command/server/orchestrator/playbooks";
import { sweepStuckTasks } from "@chain-of-command/server/orchestrator/stuckTaskSweeper";
import { logger } from "@chain-of-command/server/logger";
import { hasValidMetricsToken, METRICS_CONTENT_TYPE, metricsText, recordJobDuration } from "@chain-of-command/server/metrics";
import { captureException } from "@chain-of-command/server/sentry";

const METRICS_PORT = process.env.WORKER_METRICS_PORT ? Number(process.env.WORKER_METRICS_PORT) : 9091;

const STUCK_TASK_SWEEP_QUEUE = "stuck-task-sweep";
const STUCK_TASK_SWEEP_INTERVAL_MS = 5 * 60_000;

async function main() {
  // Unconditional, regardless of NODE_ENV — unlike the API (which can fall
  // back to the inline adapter for tests/dev-without-Redis), a standalone
  // worker process with no real queue to consume from is meaningless.
  if (!process.env.REDIS_URL) {
    throw new Error("REDIS_URL is required to run the worker");
  }

  await connectDb();
  logger.info("worker: MongoDB connected");

  // Both the enqueue side (this call) and the job handlers' own "chain to
  // the next hop" calls inside run.ts/playbooks.ts go through the same
  // getDefaultQueue() singleton — setting it here means a handler running
  // *in this process* enqueues the next hop as a real job instead of
  // silently falling back to the inline adapter.
  setDefaultQueue(new BullMqJobQueue());

  // Reaches the API's connected sockets via @socket.io/redis-adapter on its
  // `io` instance (sockets/index.ts) — this process never holds a socket
  // connection itself.
  setDefaultEmitter(createOrchestratorEmitter(new RedisEmitter(createRedisConnection())));

  const worker = createOrchestratorWorker({ runClassifyHop, runActHop, runPlaybookAdvance, runPlaybookStepResume });
  worker.on("completed", (job) => {
    logger.info({ jobId: job.id, jobName: job.name }, "worker: job completed");
    if (job.processedOn && job.finishedOn) recordJobDuration(job.name, (job.finishedOn - job.processedOn) / 1000, "completed");
  });
  worker.on("failed", (job, err) => {
    logger.error({ jobId: job?.id, jobName: job?.name, err: { message: err.message } }, "worker: job failed");
    if (job?.processedOn && job.finishedOn) recordJobDuration(job.name, (job.finishedOn - job.processedOn) / 1000, "failed");
    captureException(err);
  });
  logger.info("worker: listening for orchestrator jobs");

  // A tiny dedicated HTTP server, not Express — this is the only route the
  // worker serves, so a full framework dependency would buy nothing. Same
  // bearer-token check and content type as the API's /metrics.
  const metricsServer = createServer(async (req, res) => {
    if (req.url !== "/metrics" || req.method !== "GET") {
      res.writeHead(404).end();
      return;
    }
    if (!hasValidMetricsToken(req.headers.authorization)) {
      res.writeHead(401, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "Unauthorized" }));
      return;
    }
    res.writeHead(200, { "Content-Type": METRICS_CONTENT_TYPE }).end(await metricsText());
  });
  metricsServer.listen(METRICS_PORT, () => logger.info({ port: METRICS_PORT }, "worker: metrics server listening"));

  // Its own queue, not a job type on the per-task orchestrator queue — the
  // sweep isn't triggered by any task's lifecycle, it's a schedule.
  // upsertJobScheduler is idempotent on its id: restarting the worker
  // re-registers the same schedule rather than adding a second one.
  const sweepQueue = new Queue(STUCK_TASK_SWEEP_QUEUE, { connection: createRedisConnection() });
  await sweepQueue.upsertJobScheduler("stuck-task-sweep", { every: STUCK_TASK_SWEEP_INTERVAL_MS }, { name: "sweep" });
  const sweepWorker = new Worker(
    STUCK_TASK_SWEEP_QUEUE,
    async () => {
      await sweepStuckTasks();
    },
    { connection: createRedisConnection() }
  );
  sweepWorker.on("failed", (job, err) => {
    logger.error({ err: { message: err.message } }, "worker: stuck-task sweep failed");
    captureException(err);
  });
  logger.info({ intervalMinutes: STUCK_TASK_SWEEP_INTERVAL_MS / 60_000 }, "worker: stuck-task sweep scheduled");

  // Graceful drain: BullMQ's worker.close() waits for any active job to
  // finish before resolving, rather than killing it mid-hop — exactly what
  // PM2's reload needs for a zero-downtime-ish worker restart in Phase 6.
  const shutdown = async () => {
    logger.info("worker: shutting down, draining active job(s)…");
    await Promise.all([worker.close(), sweepWorker.close(), sweepQueue.close(), new Promise((resolve) => metricsServer.close(resolve))]);
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

main().catch((err) => {
  logger.error({ err: { name: err.name ?? err.constructor.name, message: err.message } }, "worker: failed to start");
  captureException(err);
  process.exit(1);
});
