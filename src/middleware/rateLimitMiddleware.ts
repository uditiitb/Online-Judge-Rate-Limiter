import { NextFunction, Request, Response } from "express";
import Redis from "ioredis";
import { ALGORITHM_IDS, AlgorithmId, createAlgorithm, RateProfile } from "../algorithms";
import { RateLimiter, RateLimitDecision } from "../algorithms/types";
import { config } from "../config";

let redisClient: Redis | undefined;
if (config.backend === "redis") {
  redisClient = new Redis(config.redisUrl);
}

function isAlgorithmId(v: unknown): v is AlgorithmId {
  return typeof v === "string" && (ALGORITHM_IDS as string[]).includes(v);
}

/**
 * Two very different rate budgets for the two buttons in the IDE:
 *
 * - RUN: like LeetCode's "Run Code" - only checks the visible sample tests,
 *   cheap, and users iterate on it constantly. Generous budget.
 * - SUBMIT: full judge run against hidden tests, recorded in submission
 *   history, and the thing people actually spam/farm. Tight budget - a
 *   short burst is fine (you might legitimately fix a typo and resubmit
 *   twice), but sustained hammering gets throttled hard.
 *
 * This is the real point of the exercise: the rate limiter isn't guarding
 * the whole IDE uniformly, it's guarding the expensive/abusable action
 * specifically.
 */
export const RUN_PROFILE: RateProfile = { limit: 15, windowMs: 30_000 };
export const SUBMIT_PROFILE: RateProfile = { limit: 3, windowMs: 30_000 };

function buildInstances(prefix: string, profile: RateProfile): Map<AlgorithmId, RateLimiter> {
  const map = new Map<AlgorithmId, RateLimiter>();
  for (const id of ALGORITHM_IDS) {
    map.set(
      id,
      createAlgorithm(id, { backend: config.backend, redisClient, keyPrefix: `${prefix}:${id}` }, profile)
    );
  }
  return map;
}

const runInstances = buildInstances("run", RUN_PROFILE);
const submitInstances = buildInstances("submit", SUBMIT_PROFILE);

function identityOf(req: Request): string {
  return req.header("x-user-id") ?? req.ip ?? req.socket.remoteAddress ?? "anonymous";
}

function applyHeaders(res: Response, decision: RateLimitDecision) {
  res.setHeader("X-RateLimit-Algorithm", decision.algorithm);
  res.setHeader("X-RateLimit-Limit", String(decision.limit));
  res.setHeader("X-RateLimit-Remaining", String(decision.remaining));
  if (decision.resetAt) res.setHeader("X-RateLimit-Reset", String(decision.resetAt));
}

/** Generous limiter guarding POST /api/run. Algorithm fixed to sliding-window-counter. */
export async function runLimitMiddleware(req: Request, res: Response, next: NextFunction) {
  const limiter = runInstances.get("sliding-window-counter")!;
  const decision = await limiter.consume(identityOf(req));
  applyHeaders(res, decision);

  if (!decision.allowed) {
    const retryAfterSec = decision.retryAt
      ? Math.max(1, Math.ceil((decision.retryAt - Date.now()) / 1000))
      : 1;
    res.setHeader("Retry-After", String(retryAfterSec));
    return res.status(429).json({
      error: "Too Many Requests",
      message: "You're running code too frequently. Slow down a little.",
      retryAfterSec,
    });
  }
  next();
}

/**
 * Strict limiter guarding POST /api/submit. Algorithm is selectable via
 * `?algo=` (defaults to token-bucket) purely so the UI can demonstrate how
 * each algorithm behaves under submission-spam - in a real product this
 * would be a fixed server-side choice, not client-selectable.
 */
export async function submitLimitMiddleware(req: Request, res: Response, next: NextFunction) {
  const algoParam = req.query.algo;
  const algorithmId: AlgorithmId = isAlgorithmId(algoParam) ? algoParam : "token-bucket";
  const limiter = submitInstances.get(algorithmId)!;

  const decision = await limiter.consume(identityOf(req));
  applyHeaders(res, decision);
  (req as Request & { rateLimitDecision?: RateLimitDecision }).rateLimitDecision = decision;

  if (!decision.allowed) {
    const retryAfterSec = decision.retryAt
      ? Math.max(1, Math.ceil((decision.retryAt - Date.now()) / 1000))
      : 1;
    res.setHeader("Retry-After", String(retryAfterSec));
    return res.status(429).json({
      error: "Too Many Requests",
      message: "Submitting too frequently. Please wait before submitting again.",
      algorithm: decision.algorithm,
      retryAfterSec,
    });
  }
  next();
}
