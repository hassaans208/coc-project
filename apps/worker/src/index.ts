import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Emitter as RedisEmitter } from "@socket.io/redis-emitter";
import { connectDb } from "@chain-of-command/server/db";
import { createRedisConnection } from "@chain-of-command/server/redis";
import { BullMqJobQueue, createOrchestratorWorker, setDefaultQueue } from "@chain-of-command/server/orchestrator/jobQueue";
import { setDefaultEmitter } from "@chain-of-command/server/orchestrator/emitter";
import { createOrchestratorEmitter } from "@chain-of-command/server/sockets/orchestratorEmitter";
import { runActHop, runClassifyHop } from "@chain-of-command/server/orchestrator/run";
import { runPlaybookAdvance, runPlaybookStepResume } from "@chain-of-command/server/orchestrator/playbooks";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

async function main() {
  // Unconditional, regardless of NODE_ENV — unlike the API (which can fall
  // back to the inline adapter for tests/dev-without-Redis), a standalone
  // worker process with no real queue to consume from is meaningless.
  if (!process.env.REDIS_URL) {
    throw new Error("REDIS_URL is required to run the worker");
  }

  await connectDb();
  console.log("worker: MongoDB connected");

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
  worker.on("completed", (job) => console.log(`worker: job ${job.id} (${job.name}) completed`));
  worker.on("failed", (job, err) => console.error(`worker: job ${job?.id} (${job?.name}) failed:`, err.message));
  console.log("worker: listening for orchestrator jobs");

  // Graceful drain: BullMQ's worker.close() waits for any active job to
  // finish before resolving, rather than killing it mid-hop — exactly what
  // PM2's reload needs for a zero-downtime-ish worker restart in Phase 6.
  const shutdown = async () => {
    console.log("worker: shutting down, draining active job(s)…");
    await worker.close();
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

main().catch((err) => {
  console.error("worker: failed to start:", err.name ?? err.constructor.name, err.message);
  process.exit(1);
});
