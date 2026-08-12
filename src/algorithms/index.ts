import { FixedWindowCounter } from "./FixedWindowCounter";
import { SlidingWindowLog } from "./SlidingWindowLog";
import { SlidingWindowCounter } from "./SlidingWindowCounter";
import { TokenBucket } from "./TokenBucket";
import { LeakyBucket } from "./LeakyBucket";
import { AlgorithmOptions, RateLimiter } from "./types";

export type AlgorithmId =
  | "fixed-window-counter"
  | "sliding-window-log"
  | "sliding-window-counter"
  | "token-bucket"
  | "leaky-bucket";

export const ALGORITHM_IDS: AlgorithmId[] = [
  "fixed-window-counter",
  "sliding-window-log",
  "sliding-window-counter",
  "token-bucket",
  "leaky-bucket",
];

export interface RateProfile {
  /** requests allowed per window (fixed/log/counter) or bucket capacity (bucket algos) */
  limit: number;
  /** window size in ms (fixed/log/counter) */
  windowMs: number;
}

/**
 * Build any algorithm from a single (limit, windowMs) profile so different
 * algorithms guarding the same route stay roughly comparable: `limit`
 * requests per `windowMs`, expressed as tokens/leak-rate for the bucket
 * algorithms. Only their burst/boundary *behavior* differs - that's the
 * point of letting the demo switch between them.
 */
export function createAlgorithm(
  id: AlgorithmId,
  opts: AlgorithmOptions,
  profile: RateProfile
): RateLimiter {
  const { limit, windowMs } = profile;
  const ratePerSec = limit / (windowMs / 1000);

  switch (id) {
    case "fixed-window-counter":
      return new FixedWindowCounter(limit, windowMs, opts);
    case "sliding-window-log":
      return new SlidingWindowLog(limit, windowMs, opts);
    case "sliding-window-counter":
      return new SlidingWindowCounter(limit, windowMs, opts);
    case "token-bucket":
      return new TokenBucket(limit, ratePerSec, opts);
    case "leaky-bucket":
      return new LeakyBucket(limit, ratePerSec, opts);
    default: {
      const _exhaustive: never = id;
      throw new Error(`Unknown algorithm: ${_exhaustive}`);
    }
  }
}

export * from "./types";
export { FixedWindowCounter, SlidingWindowLog, SlidingWindowCounter, TokenBucket, LeakyBucket };
