import { AlgorithmOptions, RateLimitDecision, RateLimiter } from "./types";
import { KeyMutex } from "./keyMutex";

/**
 * TOKEN BUCKET
 * -------------
 * Each key owns a bucket that holds up to `capacity` tokens and refills at
 * `refillPerSec` tokens/second (lazy refill: computed on read, no cron job
 * needed). Every request costs `cost` tokens; allowed iff enough tokens are
 * available, in which case they're deducted.
 *
 * Pros: allows short bursts up to `capacity` while enforcing a long-term
 * average rate - a great fit for an online IDE where a user might paste 10
 * files and hit "run" on all of them at once, then go idle. This is what
 * AWS API Gateway and Stripe use.
 * Cons: needs per-key state (bucket level + last refill time), slightly
 * more logic than fixed window.
 */
export class TokenBucket implements RateLimiter {
  readonly name = "token-bucket";

  private mem = new Map<string, { tokens: number; lastRefill: number }>();
  private mutex = new KeyMutex();

  /**
   * @param capacity      max tokens the bucket can hold (burst size)
   * @param refillPerSec  tokens added back per second (sustained rate)
   */
  constructor(
    private capacity: number,
    private refillPerSec: number,
    private opts: AlgorithmOptions
  ) {}

  async consume(key: string, cost = 1): Promise<RateLimitDecision> {
    const prefixedKey = `${this.opts.keyPrefix ?? "tb"}:${key}`;
    if (this.opts.backend === "redis") {
      return this.consumeRedis(prefixedKey, cost);
    }
    return this.mutex.run(prefixedKey, () => this.consumeMemory(prefixedKey, cost));
  }

  private consumeMemory(key: string, cost: number): RateLimitDecision {
    const now = Date.now();
    const entry = this.mem.get(key) ?? { tokens: this.capacity, lastRefill: now };

    const elapsedSec = (now - entry.lastRefill) / 1000;
    const refilled = Math.min(this.capacity, entry.tokens + elapsedSec * this.refillPerSec);

    const allowed = refilled >= cost;
    const tokens = allowed ? refilled - cost : refilled;
    this.mem.set(key, { tokens, lastRefill: now });

    const deficit = cost - tokens;
    const retryAt = allowed ? undefined : now + Math.ceil((deficit / this.refillPerSec) * 1000);

    return {
      allowed,
      remaining: Math.floor(tokens),
      limit: this.capacity,
      retryAt,
      algorithm: this.name,
    };
  }

  private static LUA = `
    local key = KEYS[1]
    local capacity = tonumber(ARGV[1])
    local refillPerSec = tonumber(ARGV[2])
    local cost = tonumber(ARGV[3])
    local now = tonumber(ARGV[4])

    local data = redis.call('HMGET', key, 'tokens', 'lastRefill')
    local tokens = tonumber(data[1])
    local lastRefill = tonumber(data[2])
    if tokens == nil then
      tokens = capacity
      lastRefill = now
    end

    local elapsedSec = (now - lastRefill) / 1000
    tokens = math.min(capacity, tokens + elapsedSec * refillPerSec)

    local allowed = 0
    if tokens >= cost then
      allowed = 1
      tokens = tokens - cost
    end

    redis.call('HSET', key, 'tokens', tokens, 'lastRefill', now)
    redis.call('PEXPIRE', key, math.ceil((capacity / refillPerSec) * 1000) + 1000)

    return { allowed, math.floor(tokens) }
  `;

  private async consumeRedis(key: string, cost: number): Promise<RateLimitDecision> {
    const redis = this.opts.redisClient!;
    const now = Date.now();
    const [allowed, tokens] = (await redis.eval(
      TokenBucket.LUA,
      1,
      key,
      this.capacity,
      this.refillPerSec,
      cost,
      now
    )) as [number, number];

    const deficit = cost - tokens;
    const retryAt =
      allowed === 1 ? undefined : now + Math.ceil((deficit / this.refillPerSec) * 1000);

    return {
      allowed: allowed === 1,
      remaining: tokens,
      limit: this.capacity,
      retryAt,
      algorithm: this.name,
    };
  }
}
