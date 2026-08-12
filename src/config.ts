export const config = {
  port: Number(process.env.PORT ?? 3000),
  // "memory" works out of the box for the demo. Set BACKEND=redis and
  // REDIS_URL to run the exact same algorithms distributed across
  // multiple app instances (e.g. behind a load balancer).
  backend: (process.env.BACKEND as "memory" | "redis") ?? "memory",
  redisUrl: process.env.REDIS_URL ?? "redis://localhost:6379",
};
