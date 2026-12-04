import "./bootstrapApi.js";
import { clerkMiddleware } from "@clerk/express";
import express from "express";
import cors from "cors";
import { createServer } from "node:http";
import { connectDb } from "./db.js";
import { getRedisConfigWarnings, pingRedis } from "./redis.js";
import mongoose from "mongoose";
import { createSocketServer } from "./sockets/index.js";
import { BullMqJobQueue, setDefaultQueue } from "./orchestrator/jobQueue.js";
import { setDefaultEmitter } from "./orchestrator/emitter.js";
import { tasksRouter } from "./routes/tasks.js";
import { recruitsRouter } from "./routes/recruits.js";
import { credentialsRouter } from "./routes/credentials.js";
import { orgRouter } from "./routes/org.js";
import { dashboardRouter } from "./routes/dashboard.js";
import { roleContractsRouter } from "./routes/roleContracts.js";
import { integrationsRouter } from "./routes/integrations.js";
import { jobsRouter } from "./routes/jobs.js";
import { startSlackBot, wrapEmitterWithSlack } from "./slack/bot.js";
import { logger } from "./logger.js";
import { hasValidMetricsToken, METRICS_CONTENT_TYPE, metricsText } from "./metrics.js";
import { captureException } from "./sentry.js";

const PORT = process.env.PORT ? Number(process.env.PORT) : 4000;
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN ?? "http://localhost:5173";

async function main() {
  // The inline job queue is test-only and must never silently become a
  // dev/prod fallback (see jobQueue.ts) — production has no excuse to be
  // running hops inside API requests instead of a real worker process.
  if (!process.env.REDIS_URL) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("REDIS_URL is required when NODE_ENV=production");
    }
    logger.warn("REDIS_URL not set — falling back to the inline job queue (dev only; never valid in production)");
  } else {
    setDefaultQueue(new BullMqJobQueue());
  }

  await connectDb();
  logger.info("MongoDB: connected");

  const app = express();
  app.use(cors({ origin: CLIENT_ORIGIN }));
  app.use(express.json());
  app.use(clerkMiddleware());

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

  // Infra health checks — no auth, no secrets in the response either way.
  app.get("/healthz", (_req, res) => {
    res.json({ ok: true });
  });

  app.get("/readyz", async (_req, res) => {
    const mongoUp = mongoose.connection.readyState === 1;
    const redisUp = await pingRedis();
    if (!mongoUp || !redisUp) {
      res.status(503).json({ ok: false, mongo: mongoUp, redis: redisUp });
      return;
    }
    const warnings = await getRedisConfigWarnings();
    res.json({ ok: true, mongo: true, redis: true, warnings });
  });

  // Bearer-token-protected, not org-scoped — a system-level operational
  // view, same reasoning as the stuck-task sweeper. 401 whenever the
  // header doesn't match, including when METRICS_TOKEN itself isn't set:
  // never silently expose this unauthenticated just because it wasn't configured.
  app.get("/metrics", async (req, res) => {
    if (!hasValidMetricsToken(req.headers.authorization)) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    res.set("Content-Type", METRICS_CONTENT_TYPE);
    res.send(await metricsText());
  });

  const httpServer = createServer(app);
  const { emitter: socketEmitter } = createSocketServer(httpServer);
  const emitter = wrapEmitterWithSlack(socketEmitter);
  // Used by job handlers running *in this process* — only reachable in
  // practice when the inline adapter is active (no REDIS_URL): with the
  // real queue, this process only enqueues, a separate worker process runs
  // the hops and sets its own (Redis-emitter-backed) default emitter.
  setDefaultEmitter(emitter);
  startSlackBot(emitter);

  app.use("/api/tasks", tasksRouter(emitter));
  app.use("/api/recruits", recruitsRouter());
  app.use("/api/credentials", credentialsRouter());
  app.use("/api/org", orgRouter());
  app.use("/api/dashboard", dashboardRouter());
  app.use("/api/role-contracts", roleContractsRouter());
  app.use("/api/integrations", integrationsRouter());
  app.use("/api/jobs", jobsRouter());

  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    logger.error({ err: { name: err.name, message: err.message } }, "API error");
    captureException(err);
    res.status(500).json({ error: "Internal server error" });
  });

  httpServer.listen(PORT, () => {
    logger.info({ port: PORT }, "Server listening");
  });
}

main().catch((err) => {
  logger.error({ err: { name: err.name ?? err.constructor.name, message: err.message } }, "Server failed to start");
  captureException(err);
  process.exit(1);
});
