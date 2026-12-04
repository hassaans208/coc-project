import { randomUUID } from "node:crypto";
import type { Redis } from "ioredis";
import { createRedisConnection } from "../redis.js";
import { logger } from "../logger.js";

const WINDOW_MS = 60_000;

// Atomic check-and-reserve: evicts anything outside the trailing window,
// then only adds this attempt's member if that leaves room under the
// limit. Without this being a single EVAL, two workers (or two concurrent
// jobs in one worker) could both read "count < limit" before either adds
// its own member, letting both through — exactly the race a *shared*
// limiter exists to prevent.
const RESERVE_SLOT_SCRIPT = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]
redis.call('ZREMRANGEBYSCORE', key, 0, now - window)
local count = redis.call('ZCARD', key)
if count < limit then
  redis.call('ZADD', key, now, member)
  redis.call('PEXPIRE', key, window)
  return 1
else
  return 0
end
`;

/**
 * At most `rpm` calls start within any trailing 60s window — enforced in
 * Redis (a sorted set of recent call timestamps) so the limit holds across
 * every process calling schedule() with the same `key`, not just within
 * one. Callers queue (poll with backoff) instead of failing when the
 * window is full. Falls back to the original in-process-only sliding
 * window when no REDIS_URL is configured, so local dev without Redis still
 * works — just without the cross-process guarantee, same as before V3.
 */
export class RateLimiter {
  private readonly redis: Redis | null;
  private waiting = 0;

  constructor(
    private readonly rpm: number,
    private readonly key: string = "ratelimit:gemini"
  ) {
    if (process.env.REDIS_URL) {
      this.redis = createRedisConnection();
    } else {
      logger.warn("RateLimiter: REDIS_URL not set — falling back to an in-process-only limit (fine for local dev, not for multiple processes)");
      this.redis = null;
      this.localTimestamps = [];
    }
  }

  get queueLength(): number {
    return this.waiting;
  }

  async schedule<T>(fn: () => Promise<T>): Promise<T> {
    this.waiting++;
    try {
      await this.waitForSlot();
    } finally {
      this.waiting--;
    }
    return fn();
  }

  private async waitForSlot(): Promise<void> {
    if (!this.redis) {
      return this.waitForSlotLocal();
    }
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const now = Date.now();
      const acquired = (await this.redis.eval(RESERVE_SLOT_SCRIPT, 1, this.key, now, WINDOW_MS, this.rpm, randomUUID())) as number;
      if (acquired === 1) return;

      const oldest = await this.redis.zrange(this.key, 0, 0, "WITHSCORES");
      const oldestScore = oldest[1] ? Number(oldest[1]) : now;
      const wait = Math.max(50, WINDOW_MS - (now - oldestScore) + 10);
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }

  // In-process fallback, same algorithm as the pre-V3 limiter.
  private localTimestamps: number[] = [];

  private waitForSlotLocal(): Promise<void> {
    return new Promise((resolve) => {
      const tryAcquire = () => {
        const now = Date.now();
        this.localTimestamps = this.localTimestamps.filter((t) => now - t < WINDOW_MS);
        if (this.localTimestamps.length < this.rpm) {
          this.localTimestamps.push(now);
          resolve();
          return;
        }
        const oldest = this.localTimestamps[0];
        const wait = Math.max(50, WINDOW_MS - (now - oldest) + 10);
        setTimeout(tryAcquire, wait);
      };
      tryAcquire();
    });
  }
}
