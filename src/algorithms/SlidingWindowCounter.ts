import { AlgorithmOptions, RateLimitDecision, RateLimiter } from "./types";
import { KeyMutex } from "./keyMutex";

/**
 * SLIDING WINDOW COUNTER
 * ------------------------
 * A cheap approximation of Sliding Window Log using only two fixed-window
 * counters (current + previous). The estimated count is a weighted blend:
 *
 *   estimated = currentCount + previousCount * (1 - elapsedInCurrentWindow / windowMs)
 *
 * As the current window progresses, the previous window's weight decays
 * linearly toward 0. This assumes requests were spread evenly across the
 * previous window, which is a reasonable approximation in practice.
 *
 * Pros: O(1) memory per key like Fixed Window, but smooths out the
 * boundary-burst problem. This is what Cloudflare and most production
 * gateways actually use.
 * Cons: still an approximation, not perfectly precise like the log variant.
 */
export class SlidingWindowCounter implements RateLimiter {
  readonly name = "sliding-window-counter";

  private mem = new Map<string, { windowStart: number; curr: number; prev: number }>();
  private mutex = new KeyMutex();

  constructor(
    private limit: number,
    private windowMs: number,
    private opts: AlgorithmOptions
  ) {}

  async consume(key: string, cost = 1): Promise<RateLimitDecision> {
    const prefixedKey = `${this.opts.keyPrefix ?? "swc"}:${key}`;
    if (this.opts.backend === "redis") {
      return this.consumeRedis(prefixedKey, cost);
    }
    return this.mutex.run(prefixedKey, () => this.consumeMemory(prefixedKey, cost));
  }

  private consumeMemory(key: string, cost: number): RateLimitDecision {
    const now = Date.now();
    const windowStart = Math.floor(now / this.windowMs) * this.windowMs;
    let entry = this.mem.get(key);

    if (!entry) {
      entry = { windowStart, curr: 0, prev: 0 };
    } else if (entry.windowStart !== windowStart) {
      const windowsElapsed = (windowStart - entry.windowStart) / this.windowMs;
      // if more than one full window passed with no traffic, previous decays to 0
      entry = { windowStart, curr: 0, prev: windowsElapsed === 1 ? entry.curr : 0 };
    }

    const elapsed = now - windowStart;
    const weight = 1 - elapsed / this.windowMs;
    const estimated = entry.curr + entry.prev * weight;

    const allowed = estimated + cost <= this.limit;
    if (allowed) entry.curr += cost;
    this.mem.set(key, entry);

    return {
      allowed,
      remaining: Math.max(0, Math.floor(this.limit - estimated - (allowed ? cost : 0))),
      limit: this.limit,
      resetAt: windowStart + this.windowMs,
      retryAt: allowed ? undefined : windowStart + this.windowMs,
      algorithm: this.name,
    };
  }

  private static LUA = `
    local key = KEYS[1]
    local windowMs = tonumber(ARGV[1])
    local limit = tonumber(ARGV[2])
    local cost = tonumber(ARGV[3])
    local now = tonumber(ARGV[4])

    local windowStart = math.floor(now / windowMs) * windowMs
    local data = redis.call('HMGET', key, 'windowStart', 'curr', 'prev')
    local storedStart = tonumber(data[1])
    local curr = tonumber(data[2]) or 0
    local prev = tonumber(data[3]) or 0

    if storedStart ~= windowStart then
      if storedStart ~= nil and windowStart - storedStart == windowMs then
        prev = curr
      else
        prev = 0
      end
      curr = 0
      redis.call('HSET', key, 'windowStart', windowStart, 'curr', 0, 'prev', prev)
      redis.call('PEXPIRE', key, windowMs * 2)
    end

    local elapsed = now - windowStart
    local weight = 1 - (elapsed / windowMs)
    local estimated = curr + prev * weight

    local allowed = 0
    if estimated + cost <= limit then
      allowed = 1
      redis.call('HINCRBY', key, 'curr', cost)
      curr = curr + cost
    end

    return { allowed, math.floor(limit - (curr + prev * weight)), windowStart + windowMs }
  `;

  private async consumeRedis(key: string, cost: number): Promise<RateLimitDecision> {
    const redis = this.opts.redisClient!;
    const now = Date.now();
    const [allowed, remaining, resetAt] = (await redis.eval(
      SlidingWindowCounter.LUA,
      1,
      key,
      this.windowMs,
      this.limit,
      cost,
      now
    )) as [number, number, number];

    return {
      allowed: allowed === 1,
      remaining: Math.max(0, remaining),
      limit: this.limit,
      resetAt,
      retryAt: allowed === 1 ? undefined : resetAt,
      algorithm: this.name,
    };
  }
}
