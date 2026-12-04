import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { clerkMiddleware } from "@clerk/express";
import express from "express";
import cors from "cors";
import { createServer } from "node:http";
import { connectDb } from "./db.js";
import { createSocketServer } from "./sockets/index.js";
import { tasksRouter } from "./routes/tasks.js";
import { recruitsRouter } from "./routes/recruits.js";
import { credentialsRouter } from "./routes/credentials.js";
import { orgRouter } from "./routes/org.js";
import { dashboardRouter } from "./routes/dashboard.js";
import { roleContractsRouter } from "./routes/roleContracts.js";
import { integrationsRouter } from "./routes/integrations.js";
import { startSlackBot, wrapEmitterWithSlack } from "./slack/bot.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

const PORT = process.env.PORT ? Number(process.env.PORT) : 4000;
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN ?? "http://localhost:5173";

async function main() {
  await connectDb();
  console.log("MongoDB: connected");

  const app = express();
  app.use(cors({ origin: CLIENT_ORIGIN }));
  app.use(express.json());
  app.use(clerkMiddleware());

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

  const httpServer = createServer(app);
  const { emitter: socketEmitter } = createSocketServer(httpServer);
  const emitter = wrapEmitterWithSlack(socketEmitter);
  startSlackBot(emitter);

  app.use("/api/tasks", tasksRouter(emitter));
  app.use("/api/recruits", recruitsRouter());
  app.use("/api/credentials", credentialsRouter());
  app.use("/api/org", orgRouter());
  app.use("/api/dashboard", dashboardRouter());
  app.use("/api/role-contracts", roleContractsRouter());
  app.use("/api/integrations", integrationsRouter());

  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error("API error:", err.name, err.message);
    res.status(500).json({ error: "Internal server error" });
  });

  httpServer.listen(PORT, () => {
    console.log(`Server listening on :${PORT}`);
  });
}

main().catch((err) => {
  console.error("Server failed to start:", err.name ?? err.constructor.name);
  process.exit(1);
});
