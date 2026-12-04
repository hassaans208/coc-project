import { afterAll, beforeAll, describe, expect, it } from "vitest";
import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, type ChildProcess } from "node:child_process";
import mongoose from "mongoose";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });

/**
 * Opt-in, not part of the normal `npm test` run — this spawns a real
 * `apps/worker` process via tsx and needs apps/server's dist already
 * built (apps/worker imports it via package exports pointing at
 * ./dist/*.js, not source), which every other test here doesn't require.
 * CI sets RUN_E2E_WORKER_TEST=true for the one step that's already built
 * apps/server first; local `npm test` skips this by default so an
 * everyday test run doesn't need a build step or a child process.
 *
 * This is the one test in the suite that exercises the *actual*
 * production code path (BullMqJobQueue -> Redis -> a separate worker
 * process picking up the job) end to end, rather than the inline
 * adapter every other integration test here uses — CI's own Redis
 * service container is what makes that possible without a human
 * driving it live, the way this was originally verified in V3 Phase 1.
 */
describe.skipIf(!process.env.RUN_E2E_WORKER_TEST)("real BullMQ + a real apps/worker process", () => {
  let workerProcess: ChildProcess;
  let workerLog = "";
  const ORG = "org_e2e_real_worker";
  const CMO_EMAIL = "cmo-e2e-real-worker@example.com";

  beforeAll(async () => {
    if (!process.env.REDIS_URL) throw new Error("REDIS_URL is required for this test");

    const { connectDb } = await import("../db.js");
    const { Department, Designation, Recruit, Task, TaskEvent } = await import("../models/index.js");
    await connectDb();
    await Promise.all([
      Department.deleteMany({ orgId: ORG }),
      Designation.deleteMany({ orgId: ORG }),
      Recruit.deleteMany({ orgId: ORG }),
      Task.deleteMany({ orgId: ORG }),
      TaskEvent.deleteMany({ orgId: ORG }),
    ]);
    const { seedOrgDefaults } = await import("../orgSeed.js");
    await seedOrgDefaults(ORG, CMO_EMAIL);

    const workerDir = path.resolve(__dirname, "../../../worker");
    workerProcess = spawn("npx", ["tsx", "src/index.ts"], {
      cwd: workerDir,
      env: { ...process.env, LLM_MODE: "mock" },
      stdio: "pipe",
    });
    // Captured only to enrich the error if the worker never comes up —
    // not printed unconditionally, so a passing run stays quiet.
    workerProcess.stdout?.on("data", (chunk) => (workerLog += chunk.toString()));
    workerProcess.stderr?.on("data", (chunk) => (workerLog += chunk.toString()));

    await waitFor(
      () => workerLog.includes("listening for orchestrator jobs"),
      30_000,
      () => `worker process never reported itself ready. Output so far:\n${workerLog}`
    );
  }, 40_000);

  afterAll(async () => {
    workerProcess?.kill("SIGTERM");
    const { Department, Designation, Recruit, Task, TaskEvent } = await import("../models/index.js");
    await Promise.all([
      Department.deleteMany({ orgId: ORG }),
      Designation.deleteMany({ orgId: ORG }),
      Recruit.deleteMany({ orgId: ORG }),
      Task.deleteMany({ orgId: ORG }),
      TaskEvent.deleteMany({ orgId: ORG }),
    ]);
    await mongoose.disconnect();
  });

  it("a task created through the real BullMqJobQueue is picked up and finished by the separate worker process", async () => {
    const { Recruit, Task } = await import("../models/index.js");
    const { createTask } = await import("./run.js");
    const { setDefaultQueue, BullMqJobQueue } = await import("./jobQueue.js");

    setDefaultQueue(new BullMqJobQueue());

    const cmo = await Recruit.findOne({ orgId: ORG, email: CMO_EMAIL });
    const task = await createTask({
      orgId: ORG,
      title: "Write a tagline",
      description: "Write a tagline for our product",
      createdBy: cmo!._id.toString(),
    });

    // createTask returns almost immediately with the real queue (it only
    // enqueues) — the actual classify+act hops run in workerProcess, a
    // genuinely separate OS process, so this has to poll rather than
    // assert on the immediate return value.
    const finalStatus = await waitForTaskStatus(task._id.toString(), ORG, ["DONE", "REJECTED", "AWAITING_HUMAN"], 20_000);
    expect(finalStatus).toBe("DONE");

    const finalTask = await Task.findOne({ _id: task._id, orgId: ORG });
    expect((finalTask!.payload as { output?: string })?.output).toBeTruthy();
  }, 30_000);
});

function waitFor(condition: () => boolean, timeoutMs: number, message: () => string): Promise<void> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const interval = setInterval(() => {
      if (condition()) {
        clearInterval(interval);
        resolve();
      } else if (Date.now() - start > timeoutMs) {
        clearInterval(interval);
        reject(new Error(message()));
      }
    }, 200);
  });
}

async function waitForTaskStatus(taskId: string, orgId: string, terminalStatuses: string[], timeoutMs: number): Promise<string> {
  const { Task } = await import("../models/index.js");
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const task = await Task.findOne({ _id: taskId, orgId });
    if (task && terminalStatuses.includes(task.status)) return task.status;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`Task ${taskId} never reached a terminal status within ${timeoutMs}ms`);
}
