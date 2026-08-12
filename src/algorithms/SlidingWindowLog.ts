import { AlgorithmOptions, RateLimitDecision, RateLimiter } from "./types";
import { KeyMutex } from "./keyMutex";

/**
 * SLIDING WINDOW LOG
 * -------------------
 * Store the exact timestamp of every accepted request in a log (Redis: a
 * sorted set scored by timestamp). On each request, drop entries older than
 * `now - windowMs`, then check `log.length < limit`.
 *
 * Pros: perfectly accurate, no boundary burst problem.
 * Cons: O(limit) memory per key and O(log n) work per request - expensive
 * at high limits/high traffic. Rarely used at Google/Stripe scale for that
 * reason, but great for low-volume, high-precision needs (e.g. limiting
 * "compile & run" jobs per user, which are inherently rate-limited already).
 */
export class SlidingWindowLog implements RateLimiter {
  readonly name = "sliding-window-log";

  private mem = new Map<string, number[]>();
  private mutex = new KeyMutex();

  constructor(
    private limit: number,
    private windowMs: number,
    private opts: AlgorithmOptions
  ) {}

  async consume(key: string, cost = 1): Promise<RateLimitDecision> {
    const prefixedKey = `${this.opts.keyPrefix ?? "swl"}:${key}`;
    if (this.opts.backend === "redis") {
      return this.consumeRedis(prefixedKey, cost);
    }
    return this.mutex.run(prefixedKey, () => this.consumeMemory(prefixedKey, cost));
  }

  private consumeMemory(key: string, cost: number): RateLimitDecision {
    const now = Date.now();
    const cutoff = now - this.windowMs;
    let log = this.mem.get(key) ?? [];
    log = log.filter((ts) => ts > cutoff);

    const allowed = log.length + cost <= this.limit;
    if (allowed) {
      for (let i = 0; i < cost; i++) log.push(now);
    }
    this.mem.set(key, log);

    const oldest = log[0] ?? now;
    return {
      allowed,
      remaining: Math.max(0, this.limit - log.length),
      limit: this.limit,
      resetAt: oldest + this.windowMs,
      retryAt: allowed ? undefined : oldest + this.windowMs,
      algorithm: this.name,
    };
  }

  // ZADD the new timestamp(s), trim anything outside the window, then COUNT.
  private static LUA = `
    local key = KEYS[1]
    local windowMs = tonumber(ARGV[1])
    local limit = tonumber(ARGV[2])
    local cost = tonumber(ARGV[3])
    local now = tonumber(ARGV[4])

    local cutoff = now - windowMs
    redis.call('ZREMRANGEBYSCORE', key, '-inf', cutoff)
    local currentCount = redis.call('ZCARD', key)

    local allowed = 0
    if currentCount + cost <= limit then
      allowed = 1
      for i = 1, cost do
        -- unique member per call: timestamp + random suffix avoids collisions
        redis.call('ZADD', key, now, now .. '-' .. i .. '-' .. math.random(1, 1000000))
      end
      currentCount = currentCount + cost
    end
    redis.call('PEXPIRE', key, windowMs)

    local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
    local oldestTs = now
    if #oldest > 0 then oldestTs = tonumber(oldest[2]) end

    return { allowed, currentCount, oldestTs + windowMs }
  `;

  private async consumeRedis(key: string, cost: number): Promise<RateLimitDecision> {
    const redis = this.opts.redisClient!;
    const now = Date.now();
    const [allowed, count, resetAt] = (await redis.eval(
      SlidingWindowLog.LUA,
      1,
      key,
      this.windowMs,
      this.limit,
      cost,
      now
    )) as [number, number, number];

    return {
      allowed: allowed === 1,
      remaining: Math.max(0, this.limit - count),
      limit: this.limit,
      resetAt,
      retryAt: allowed === 1 ? undefined : resetAt,
      algorithm: this.name,
    };
  }
}
