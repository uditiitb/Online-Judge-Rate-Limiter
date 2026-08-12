import { FixedWindowCounter } from "../src/algorithms/FixedWindowCounter";
import { SlidingWindowLog } from "../src/algorithms/SlidingWindowLog";
import { SlidingWindowCounter } from "../src/algorithms/SlidingWindowCounter";
import { TokenBucket } from "../src/algorithms/TokenBucket";
import { LeakyBucket } from "../src/algorithms/LeakyBucket";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const opts = { backend: "memory" as const };

describe("FixedWindowCounter", () => {
  it("allows up to the limit then blocks within the same window", async () => {
    const rl = new FixedWindowCounter(3, 500, opts);
    const key = `fwc-${Date.now()}-${Math.random()}`;
    const results = [];
    for (let i = 0; i < 4; i++) results.push((await rl.consume(key)).allowed);
    expect(results).toEqual([true, true, true, false]);
  });

  it("resets after the window elapses", async () => {
    const rl = new FixedWindowCounter(2, 300, opts);
    const key = `fwc-reset-${Date.now()}-${Math.random()}`;
    expect((await rl.consume(key)).allowed).toBe(true);
    expect((await rl.consume(key)).allowed).toBe(true);
    expect((await rl.consume(key)).allowed).toBe(false);
    await wait(350);
    expect((await rl.consume(key)).allowed).toBe(true);
  });
});

describe("SlidingWindowLog", () => {
  it("enforces the exact count within the rolling window", async () => {
    const rl = new SlidingWindowLog(3, 400, opts);
    const key = `swl-${Date.now()}-${Math.random()}`;
    expect((await rl.consume(key)).allowed).toBe(true);
    expect((await rl.consume(key)).allowed).toBe(true);
    expect((await rl.consume(key)).allowed).toBe(true);
    expect((await rl.consume(key)).allowed).toBe(false);
    await wait(450);
    // old timestamps have aged out entirely
    expect((await rl.consume(key)).allowed).toBe(true);
  });
});

describe("SlidingWindowCounter", () => {
  it("blocks once the weighted estimate exceeds the limit", async () => {
    const rl = new SlidingWindowCounter(4, 400, opts);
    const key = `swc-${Date.now()}-${Math.random()}`;
    const results = [];
    for (let i = 0; i < 5; i++) results.push((await rl.consume(key)).allowed);
    expect(results.filter(Boolean).length).toBeLessThanOrEqual(4);
    expect(results[results.length - 1]).toBe(false);
  });
});

describe("TokenBucket", () => {
  it("allows a burst up to capacity, then throttles", async () => {
    const rl = new TokenBucket(5, 5 /* tokens/sec */, opts);
    const key = `tb-${Date.now()}-${Math.random()}`;
    const results = [];
    for (let i = 0; i < 6; i++) results.push((await rl.consume(key)).allowed);
    expect(results).toEqual([true, true, true, true, true, false]);
  });

  it("refills over time", async () => {
    const rl = new TokenBucket(2, 10 /* tokens/sec -> ~1 token per 100ms */, opts);
    const key = `tb-refill-${Date.now()}-${Math.random()}`;
    await rl.consume(key);
    await rl.consume(key);
    expect((await rl.consume(key)).allowed).toBe(false);
    await wait(150);
    expect((await rl.consume(key)).allowed).toBe(true);
  });
});

describe("LeakyBucket", () => {
  it("absorbs a burst up to capacity, then rejects overflow", async () => {
    const rl = new LeakyBucket(5, 5 /* leak/sec */, opts);
    const key = `lb-${Date.now()}-${Math.random()}`;
    const results = [];
    for (let i = 0; i < 6; i++) results.push((await rl.consume(key)).allowed);
    expect(results).toEqual([true, true, true, true, true, false]);
  });

  it("drains over time, freeing capacity", async () => {
    const rl = new LeakyBucket(2, 10 /* leak/sec */, opts);
    const key = `lb-drain-${Date.now()}-${Math.random()}`;
    await rl.consume(key);
    await rl.consume(key);
    expect((await rl.consume(key)).allowed).toBe(false);
    await wait(150);
    expect((await rl.consume(key)).allowed).toBe(true);
  });
});

describe("concurrent requests for the same key are serialized (no race)", () => {
  it("never allows more than `limit` even when fired concurrently", async () => {
    const rl = new FixedWindowCounter(5, 1000, opts);
    const key = `race-${Date.now()}-${Math.random()}`;
    const outcomes = await Promise.all(Array.from({ length: 20 }, () => rl.consume(key)));
    const allowedCount = outcomes.filter((o) => o.allowed).length;
    expect(allowedCount).toBe(5);
  });
});
