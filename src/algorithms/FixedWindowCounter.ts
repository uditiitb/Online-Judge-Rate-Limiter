import { AlgorithmOptions, RateLimitDecision, RateLimiter } from "./types";
import { KeyMutex } from "./keyMutex";

/**
 * FIXED WINDOW COUNTER
 * ---------------------
 * Divide time into fixed-size buckets (e.g. every 60s aligned to epoch).
 * Keep a counter per (key, windowId). Increment on every request; allow
 * while count <= limit.
 *
 * Pros: O(1) memory per key, trivial to reason about.
 * Cons: burst at window boundary - a client can send `limit` requests at
 * 00:59 and another `limit` at 01:00, i.e. 2x limit in a short instant.
 * This is the classic "boundary problem" that Sliding Window Counter fixes.
 */
export class FixedWindowCounter implements RateLimiter {
  readonly name = "fixed-window-counter";

  private mem = new Map<string, { windowStart: number; count: number }>();
  private mutex = new KeyMutex();

  constructor(
    private limit: number,
    private windowMs: number,
    private opts: AlgorithmOptions
  ) {}

  async consume(key: string, cost = 1): Promise<RateLimitDecision> {
    const prefixedKey = `${this.opts.keyPrefix ?? "fwc"}:${key}`;
    if (this.opts.backend === "redis") {
      return this.consumeRedis(prefixedKey, cost);
    }
    return this.mutex.run(prefixedKey, () => this.consumeMemory(prefixedKey, cost));
  }

  private consumeMemory(key: string, cost: number): RateLimitDecision {
    const now = Date.now();
    const windowStart = Math.floor(now / this.windowMs) * this.windowMs;
    const entry = this.mem.get(key);

    let count: number;
    if (!entry || entry.windowStart !== windowStart) {
      count = 0;
      this.mem.set(key, { windowStart, count: 0 });
    } else {
      count = entry.count;
    }

    const resetAt = windowStart + this.windowMs;
    const allowed = count + cost <= this.limit;
    if (allowed) {
      this.mem.get(key)!.count = count + cost;
    }

    return {
      allowed,
      remaining: Math.max(0, this.limit - (allowed ? count + cost : count)),
      limit: this.limit,
      resetAt,
      retryAt: allowed ? undefined : resetAt,
      algorithm: this.name,
    };
  }

  // Lua keeps "read counter, maybe reset for new window, increment, set TTL" atomic.
  private static LUA = `
    local key = KEYS[1]
    local windowMs = tonumber(ARGV[1])
    local limit = tonumber(ARGV[2])
    local cost = tonumber(ARGV[3])
    local now = tonumber(ARGV[4])

    local windowStart = math.floor(now / windowMs) * windowMs
    local data = redis.call('HMGET', key, 'windowStart', 'count')
    local storedStart = tonumber(data[1])
    local count = tonumber(data[2]) or 0

    if storedStart ~= windowStart then
      count = 0
      redis.call('HSET', key, 'windowStart', windowStart, 'count', 0)
      redis.call('PEXPIRE', key, windowMs * 2)
    end

    local allowed = 0
    if count + cost <= limit then
      allowed = 1
      redis.call('HINCRBY', key, 'count', cost)
      count = count + cost
    end

    return { allowed, count, windowStart + windowMs }
  `;

  private async consumeRedis(key: string, cost: number): Promise<RateLimitDecision> {
    const redis = this.opts.redisClient!;
    const now = Date.now();
    const [allowed, count, resetAt] = (await redis.eval(
      FixedWindowCounter.LUA,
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
