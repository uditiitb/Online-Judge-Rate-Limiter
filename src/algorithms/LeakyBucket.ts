import { AlgorithmOptions, RateLimitDecision, RateLimiter } from "./types";
import { KeyMutex } from "./keyMutex";

/**
 * LEAKY BUCKET (as a meter, i.e. no actual queue/worker)
 * --------------------------------------------------------
 * Model the bucket's water level instead of a token count. Every accepted
 * request adds `cost` to the level; the level "leaks" (drains) at a fixed
 * `leakPerSec` rate over time. Allowed iff level + cost <= capacity.
 *
 * This is the mirror image of Token Bucket: instead of tokens refilling up
 * to a burst allowance, "work" drains down to a steady processing rate.
 * It's the natural fit when requests get queued and processed by a worker
 * at a constant rate - e.g. an online IDE's code-execution queue, where the
 * sandbox pool can only actually *run* N jobs/sec no matter how many were
 * submitted.
 *
 * Pros: enforces a strictly smooth outflow rate, no burst at all (unlike
 * token bucket where the whole capacity can fire at once).
 * Cons: bursty legitimate traffic gets throttled even if the server has
 * spare capacity right now.
 */
export class LeakyBucket implements RateLimiter {
  readonly name = "leaky-bucket";

  private mem = new Map<string, { level: number; lastLeak: number }>();
  private mutex = new KeyMutex();

  /**
   * @param capacity    max "water level" (burst the bucket can absorb before overflow)
   * @param leakPerSec  how much level drains per second (sustained processing rate)
   */
  constructor(
    private capacity: number,
    private leakPerSec: number,
    private opts: AlgorithmOptions
  ) {}

  async consume(key: string, cost = 1): Promise<RateLimitDecision> {
    const prefixedKey = `${this.opts.keyPrefix ?? "lb"}:${key}`;
    if (this.opts.backend === "redis") {
      return this.consumeRedis(prefixedKey, cost);
    }
    return this.mutex.run(prefixedKey, () => this.consumeMemory(prefixedKey, cost));
  }

  private consumeMemory(key: string, cost: number): RateLimitDecision {
    const now = Date.now();
    const entry = this.mem.get(key) ?? { level: 0, lastLeak: now };

    const elapsedSec = (now - entry.lastLeak) / 1000;
    const leaked = Math.max(0, entry.level - elapsedSec * this.leakPerSec);

    const allowed = leaked + cost <= this.capacity;
    const level = allowed ? leaked + cost : leaked;
    this.mem.set(key, { level, lastLeak: now });

    const overflow = level + cost - this.capacity;
    const retryAt = allowed ? undefined : now + Math.ceil((overflow / this.leakPerSec) * 1000);

    return {
      allowed,
      remaining: Math.max(0, Math.floor(this.capacity - level)),
      limit: this.capacity,
      retryAt,
      algorithm: this.name,
    };
  }

  private static LUA = `
    local key = KEYS[1]
    local capacity = tonumber(ARGV[1])
    local leakPerSec = tonumber(ARGV[2])
    local cost = tonumber(ARGV[3])
    local now = tonumber(ARGV[4])

    local data = redis.call('HMGET', key, 'level', 'lastLeak')
    local level = tonumber(data[1])
    local lastLeak = tonumber(data[2])
    if level == nil then
      level = 0
      lastLeak = now
    end

    local elapsedSec = (now - lastLeak) / 1000
    level = math.max(0, level - elapsedSec * leakPerSec)

    local allowed = 0
    if level + cost <= capacity then
      allowed = 1
      level = level + cost
    end

    redis.call('HSET', key, 'level', level, 'lastLeak', now)
    redis.call('PEXPIRE', key, math.ceil((capacity / leakPerSec) * 1000) + 1000)

    return { allowed, math.floor(capacity - level) }
  `;

  private async consumeRedis(key: string, cost: number): Promise<RateLimitDecision> {
    const redis = this.opts.redisClient!;
    const now = Date.now();
    const [allowed, remaining] = (await redis.eval(
      LeakyBucket.LUA,
      1,
      key,
      this.capacity,
      this.leakPerSec,
      cost,
      now
    )) as [number, number];

    const retryAt =
      allowed === 1 ? undefined : now + Math.ceil((cost - remaining) / this.leakPerSec) * 1000;

    return {
      allowed: allowed === 1,
      remaining,
      limit: this.capacity,
      retryAt,
      algorithm: this.name,
    };
  }
}
