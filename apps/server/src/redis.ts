import { Redis } from "ioredis";
import { logger } from "./logger.js";

let client: Redis | null = null;

/**
 * Shared Redis client — used by /readyz now, and by BullMQ, the rate
 * limiter, and the Socket.IO adapter once those land in later V3 phases.
 * Throws immediately (not a silent hang) if REDIS_URL is missing; a short
 * connectTimeout keeps /readyz checks from hanging when Redis is down
 * rather than just unreachable-but-configured.
 */
export function getRedis(): Redis {
  if (client) return client;

  const url = process.env.REDIS_URL;
  if (!url) {
    throw new Error("REDIS_URL is not set");
  }

  client = new Redis(url, {
    connectTimeout: 2000,
    maxRetriesPerRequest: 1,
    retryStrategy: (times) => Math.min(times * 200, 2000),
  });
  client.on("error", (err) => {
    logger.error({ err: { message: err.message } }, "Redis connection error");
  });

  return client;
}

/**
 * A fresh, dedicated connection — for BullMQ (Queue/Worker) and anything
 * else (the Socket.IO Redis adapter's pub/sub pair, the rate limiter) that
 * shouldn't share a connection with getRedis()'s general-purpose client.
 * `maxRetriesPerRequest: null` is BullMQ's own documented requirement
 * (its blocking commands can't use ioredis's request-level retry limit);
 * harmless for the other consumers too.
 */
export function createRedisConnection(): Redis {
  const url = process.env.REDIS_URL;
  if (!url) {
    throw new Error("REDIS_URL is not set");
  }
  return new Redis(url, { maxRetriesPerRequest: null });
}

/** True only if Redis actually responds to a PING right now — never throws. */
export async function pingRedis(): Promise<boolean> {
  try {
    return (await getRedis().ping()) === "PONG";
  } catch {
    return false;
  }
}

export async function disconnectRedis(): Promise<void> {
  if (!client) return;
  await client.quit().catch(() => {});
  client = null;
}

/**
 * Configuration hygiene, not reachability — reported as /readyz warnings,
 * never a 503. BullMQ job data must never be evicted under memory pressure
 * (requires maxmemory-policy=noeviction, which happens to be Redis's own
 * default — a misconfigured instance is the unusual case, not the norm),
 * and job state needs to survive a Redis restart (appendonly=yes), the
 * same durability expectation already placed on Mongo. Documented in
 * scripts/server-setup.md alongside why each one matters here.
 */
export async function getRedisConfigWarnings(): Promise<string[]> {
  const warnings: string[] = [];
  try {
    const redis = getRedis();
    const [, maxmemoryPolicy] = await redis.config("GET", "maxmemory-policy");
    const [, appendonly] = await redis.config("GET", "appendonly");
    if (maxmemoryPolicy !== "noeviction") {
      warnings.push(`maxmemory-policy is "${maxmemoryPolicy}", expected "noeviction" — BullMQ job data could be evicted under memory pressure`);
    }
    if (appendonly !== "yes") {
      warnings.push(`appendonly is "${appendonly}", expected "yes" — job state would not survive a Redis restart`);
    }
  } catch {
    // Redis itself is unreachable — pingRedis() already reports that as a
    // hard failure; nothing useful to add here.
  }
  return warnings;
}
