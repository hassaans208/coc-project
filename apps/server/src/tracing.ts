import { NodeSDK } from "@opentelemetry/sdk-node";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { MongoDBInstrumentation } from "@opentelemetry/instrumentation-mongodb";
import { IORedisInstrumentation } from "@opentelemetry/instrumentation-ioredis";
import { ExpressInstrumentation } from "@opentelemetry/instrumentation-express";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { ATTR_SERVICE_NAME } from "@opentelemetry/semantic-conventions";
import { trace, SpanStatusCode, type Span, type Tracer } from "@opentelemetry/api";
import { logger } from "./logger.js";

let sdk: NodeSDK | null = null;

/**
 * No-op (no TracerProvider registered, every span a harmless no-op object)
 * unless OTEL_EXPORTER_OTLP_ENDPOINT is set — this is the default for every
 * environment that hasn't configured a collector, including every test run
 * and most local dev. Call once, as early as possible (before anything that
 * might import mongoose/ioredis/express), from each process's entrypoint —
 * MongoDB/ioredis/Express instrumentation patches `require`, which only
 * catches modules not yet loaded at the time `start()` runs.
 */
export function startTracing(serviceName: "api" | "worker"): void {
  const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  if (!endpoint) return;

  sdk = new NodeSDK({
    resource: resourceFromAttributes({ [ATTR_SERVICE_NAME]: `chain-of-command-${serviceName}` }),
    traceExporter: new OTLPTraceExporter({ url: `${endpoint}/v1/traces` }),
    instrumentations: [new MongoDBInstrumentation(), new IORedisInstrumentation(), new ExpressInstrumentation()],
  });
  sdk.start();
  logger.info({ endpoint }, `tracing: started for ${serviceName}`);
}

export async function shutdownTracing(): Promise<void> {
  await sdk?.shutdown();
}

/**
 * Manual spans for the application-level concepts auto-instrumentation
 * can't see on its own: one per task (rooted in createTask), one per queued
 * job (classify/act/playbookAdvance/playbookStepResume), one per LLM call,
 * one per tool call. A no-op tracer (same no-op behavior as the rest of the
 * API) when startTracing() was never called — trace.getTracer() always
 * returns a working Tracer, backed by a no-op TracerProvider by default.
 */
export const tracer: Tracer = trace.getTracer("chain-of-command");

/** Starts `name` as a span, runs `fn`, records any thrown error on the span, always ends it — the try/catch/finally every manual span here needs, written once. */
export async function withSpan<T>(name: string, fn: (span: Span) => Promise<T>): Promise<T> {
  return tracer.startActiveSpan(name, async (span) => {
    try {
      return await fn(span);
    } catch (err) {
      span.recordException(err as Error);
      span.setStatus({ code: SpanStatusCode.ERROR, message: (err as Error).message });
      throw err;
    } finally {
      span.end();
    }
  });
}
