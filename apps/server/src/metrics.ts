import { Counter, Gauge, Histogram, Registry } from "prom-client";
import { Task } from "./models/index.js";
import { TASK_STATUSES } from "./models/Task.js";
import { getIntrospectionQueue } from "./orchestrator/jobQueue.js";

export const register = new Registry();

/**
 * Cross-org by nature, same as the stuck-task sweeper — this is a system-
 * level view of the whole deployment, not a request scoped to one org, so
 * it uses Task.collection (the raw driver) to bypass orgScopePlugin rather
 * than adding an exception to the plugin.
 */
new Gauge({
  name: "tasks_by_status",
  help: "Number of tasks currently in each status, across all orgs",
  labelNames: ["status"],
  registers: [register],
  async collect() {
    const counts = await Task.collection.aggregate<{ _id: string; count: number }>([{ $group: { _id: "$status", count: { $sum: 1 } } }]).toArray();
    const countByStatus = new Map(counts.map((row) => [row._id, row.count]));
    for (const status of TASK_STATUSES) {
      this.set({ status }, countByStatus.get(status) ?? 0);
    }
  },
});

new Gauge({
  name: "approvals_waiting",
  help: "Number of tasks currently AWAITING_HUMAN, across all orgs",
  registers: [register],
  async collect() {
    this.set(await Task.collection.countDocuments({ status: "AWAITING_HUMAN" }));
  },
});

const QUEUE_STATES = ["waiting", "active", "delayed", "failed", "completed"] as const;

new Gauge({
  name: "queue_depth",
  help: "Number of jobs in the orchestrator BullMQ queue, by state",
  labelNames: ["state"],
  registers: [register],
  async collect() {
    const queue = getIntrospectionQueue();
    if (!queue) return;
    const counts = await queue.getJobCounts(...QUEUE_STATES);
    for (const state of QUEUE_STATES) {
      this.set({ state }, counts[state] ?? 0);
    }
  },
});

new Gauge({
  name: "failed_job_count",
  help: "Number of jobs currently in the orchestrator BullMQ queue's failed state",
  registers: [register],
  async collect() {
    const queue = getIntrospectionQueue();
    this.set(queue ? await queue.getJobCountByTypes("failed") : 0);
  },
});

const jobDuration = new Histogram({
  name: "job_duration_seconds",
  help: "Orchestrator job processing duration",
  labelNames: ["job", "status"],
  registers: [register],
});

/** Called from apps/worker's BullMQ Worker completed/failed listeners — the only place a job's actual processing time is known. */
export function recordJobDuration(jobName: string, durationSeconds: number, status: "completed" | "failed"): void {
  jobDuration.observe({ job: jobName, status }, durationSeconds);
}

const llmLatency = new Histogram({
  name: "llm_latency_seconds",
  help: "LLM call latency",
  labelNames: ["provider", "operation"],
  registers: [register],
});

const llmErrors = new Counter({
  name: "llm_errors_total",
  help: "LLM call errors",
  labelNames: ["provider", "operation"],
  registers: [register],
});

/** Called from each LlmProvider implementation (today, just gemini.ts) around its classify/act calls. */
export function recordLlmCall(provider: string, operation: "classify" | "act", durationSeconds: number, ok: boolean): void {
  llmLatency.observe({ provider, operation }, durationSeconds);
  if (!ok) llmErrors.inc({ provider, operation });
}

export const METRICS_CONTENT_TYPE = register.contentType;

export async function metricsText(): Promise<string> {
  return register.metrics();
}

/** Shared by the API's Express route and the worker's own tiny HTTP server — same bearer-token check either way. */
export function hasValidMetricsToken(authorizationHeader: string | undefined): boolean {
  const token = process.env.METRICS_TOKEN;
  if (!token) return false;
  return authorizationHeader === `Bearer ${token}`;
}
