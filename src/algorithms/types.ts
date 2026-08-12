/**
 * Shared contracts for every rate limiting algorithm implementation.
 *
 * Every algorithm answers one question for a given `key` (e.g. userId, apiKey, IP):
 * "is this request allowed right now, and when can the caller try again?"
 */

export interface RateLimitDecision {
  allowed: boolean;
  /** requests (or tokens) left in the current accounting window */
  remaining: number;
  /** the configured limit, echoed back for clients / headers */
  limit: number;
  /** epoch ms when the caller should retry if blocked (best-effort) */
  retryAt?: number;
  /** epoch ms when the current window fully resets */
  resetAt?: number;
  /** which algorithm produced this decision, useful for the dashboard */
  algorithm: string;
}

export interface RateLimiter {
  readonly name: string;
  /**
   * @param key   identity being limited (userId / apiKey / IP)
   * @param cost  how many "units" this request consumes (default 1).
   *              Useful for an IDE: a "run code" request might cost 5,
   *              a "lint" request might cost 1.
   */
  consume(key: string, cost?: number): Promise<RateLimitDecision>;
}

/** Backend selector shared by every algorithm's constructor options. */
export type BackendKind = "memory" | "redis";

export interface AlgorithmOptions {
  backend: BackendKind;
  redisClient?: import("ioredis").Redis;
  /** namespace prefix so multiple algorithms can share one Redis/memory space */
  keyPrefix?: string;
}
