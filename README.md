# CodeArena — a LeetCode-style judge with real submission rate limiting

A small online IDE/judge (pick a problem, write JS, **Run** against sample
tests, **Submit** for a full verdict against hidden tests) built specifically
to demonstrate *why and how* you rate limit the **Submit** action — the
expensive, abusable one — while leaving **Run** generous, exactly like real
judges (LeetCode, HackerRank, Codeforces) do.

## Why Submit specifically?

- **Run** just executes your code against 2 visible sample tests. Cheap,
  and you're expected to hit it constantly while iterating. Generous budget.
- **Submit** runs sample + hidden tests, records a graded attempt in your
  history, and is the thing people script-spam to brute-force hidden edge
  cases or hammer a judge's compute. This is the endpoint that actually
  needs protecting.

That split — one lenient limiter, one strict limiter, on two different
routes of the same product — is the realistic version of "add a rate
limiter," instead of a single uniform limit on every request.

## Architecture

```mermaid
flowchart LR
    UI[CodeArena UI<br/>CodeMirror editor] -->|POST /api/run| RunMW[runLimitMiddleware<br/>sliding-window-counter<br/>15 req / 30s]
    UI -->|POST /api/submit?algo=...| SubMW[submitLimitMiddleware<br/>selectable algorithm<br/>3 req / 30s]
    RunMW --> Judge[judge.ts<br/>vm-sandboxed execution]
    SubMW --> Judge
    SubMW -->|blocked| Deny[429 + Retry-After<br/>+ cooldown countdown in UI]
    Judge --> History[(submission history<br/>per user, in-memory)]
    Judge --> UI
```

- `src/algorithms/*` — the five rate limiting algorithms from the original
  system-design exercise (Fixed Window, Sliding Window Log, Sliding Window
  Counter, Token Bucket, Leaky Bucket), unchanged. Each still supports an
  in-memory backend (single instance) or Redis + Lua (distributed).
- `src/middleware/rateLimitMiddleware.ts` — two purpose-built middlewares:
  `runLimitMiddleware` (fixed to sliding-window-counter, generous) and
  `submitLimitMiddleware` (algorithm selectable via `?algo=`, defaults to
  **token bucket** — capacity 3, so a legitimate "fix a typo, resubmit"
  burst goes through, but sustained spam gets throttled to ~1 submission /
  10s).
- `src/ide/problems.ts` — a small problem bank (Two Sum, Valid Palindrome,
  Fizz Buzz) each with sample tests (shown) and hidden tests (judge-only).
- `src/ide/judge.ts` — runs submitted code in Node's `vm` module with a
  timeout, per test case, and classifies the result as **Accepted / Wrong
  Answer / Runtime Error / Time Limit Exceeded**.
- `src/ide/submissions.ts` — in-memory per-user submission history.
- `public/index.html` — the actual IDE: problem panel, CodeMirror editor,
  Run/Submit buttons, live test results, submission history, and a
  cooldown countdown that appears the moment Submit gets rate limited.

> **Sandboxing caveat:** Node's `vm` module is not a real security
> boundary — a determined user could escape it. That's fine here since the
> point of this project is the rate limiter, not the sandbox. A production
> judge runs untrusted code in a disposable container/microVM (gVisor,
> Firecracker) with no network access, same as Judge0 or LeetCode's actual
> execution backend.

## Running it

```bash
npm install
npm run dev
# -> http://localhost:3000
```

Try this to see the rate limiter in action:
1. Solve "Two Sum" (the starter code is already correct — just hit Submit).
2. Hit **Submit** three times fast — all three go through (that's the
   token bucket's burst capacity).
3. Hit **Submit** a fourth time immediately — you'll get throttled, with a
   countdown in the toolbar showing exactly when you can submit again.
4. Switch the "submit guarded by" dropdown to **leaky-bucket** and repeat —
   notice it recovers as a strict linear drain instead of the token
   bucket's allow-a-burst-then-refill pattern. Try **fixed-window-counter**
   too and you can catch the classic boundary-burst edge case if you time
   it around a window reset.

For the distributed/Redis-backed version: `docker compose up --build`.

## API

```
GET  /api/problems                 -> [{ id, title, difficulty }]
GET  /api/problems/:id             -> full problem incl. starter code + sample tests
POST /api/run                      -> { verdict, results }        (sample tests only)
POST /api/submit?algo=<algorithm>  -> { verdict, passed, total, results }
GET  /api/submissions              -> this user's submission history
```

`algorithm` is one of `fixed-window-counter`, `sliding-window-log`,
`sliding-window-counter`, `token-bucket`, `leaky-bucket` — selectable here
purely for the demo; a real product would fix this server-side.

Every response carries `X-RateLimit-Limit` / `X-RateLimit-Remaining` /
`X-RateLimit-Reset` headers; a 429 also carries `Retry-After`.

## Tests

```bash
npm test
```

- `tests/algorithms.test.ts` — allow/block/recovery behavior and a
  concurrency race test for each of the 5 algorithms.
- `tests/judge.test.ts` — correct code → Accepted, wrong code → Wrong
  Answer, throwing code → Runtime Error, infinite loop → Time Limit
  Exceeded (proves the `vm` timeout actually cuts off runaway code).

## Design notes worth knowing for an interview

- **Different budgets for different actions on the same resource.** The
  interesting rate-limiting decisions are rarely "what's our global QPS
  limit" — they're "which specific action is expensive/abusable, and what
  budget matches its real cost." Run vs Submit here mirrors CDN vs origin,
  or read vs write API limits, in a real system.
- **Burst tolerance is a product decision, not just a technical one.**
  Token bucket's "allow 3 fast, then cool down" is more forgiving of a
  genuine typo-fix-resubmit flow than Leaky Bucket's strict linear drain —
  worth choosing deliberately rather than defaulting to whichever is
  easiest to implement.
- **Identity matters more than the algorithm.** Every algorithm here keys
  on `x-user-id` (falling back to IP). In production that's an
  authenticated user ID or API key — IP-based limiting is easy to evade
  and breaks for users behind shared NATs/corporate proxies.
- **The judge and the rate limiter are decoupled on purpose.** `judge.ts`
  has no idea a rate limiter exists; the middleware runs first and short-
  circuits with 429 before any code executes. That ordering matters: you
  want to reject over-budget requests as cheaply as possible, before
  spending CPU on the expensive part.

## References

- https://cloud.google.com/architecture/rate-limiting-strategies-techniques
- https://blog.cloudflare.com/counting-things-a-lot-of-different-things/
- https://stripe.com/blog/rate-limiters
- https://engineering.classdojo.com/blog/2015/02/06/rolling-rate-limiter/
- https://konghq.com/blog/how-to-design-a-scalable-rate-limiting-algorithm
