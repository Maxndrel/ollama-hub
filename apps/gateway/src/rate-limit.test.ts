import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { TokenBucketLimiter, rateLimit } from "./rate-limit.js";

describe("TokenBucketLimiter", () => {
  it("allows a burst up to capacity, then rejects with a retry hint", () => {
    const limiter = new TokenBucketLimiter({ capacity: 3, refillPerSecond: 1, now: () => 0 });
    expect(limiter.take("k").allowed).toBe(true);
    expect(limiter.take("k").allowed).toBe(true);
    expect(limiter.take("k").allowed).toBe(true);
    expect(limiter.take("k")).toEqual({ allowed: false, retryAfterSeconds: 1 });
  });

  it("refills over time but never beyond capacity", () => {
    let time = 0;
    const limiter = new TokenBucketLimiter({ capacity: 3, refillPerSecond: 1, now: () => time });
    for (let i = 0; i < 3; i += 1) {
      limiter.take("k");
    }
    time = 500;
    expect(limiter.take("k").allowed).toBe(false);
    time = 1500;
    expect(limiter.take("k").allowed).toBe(true);
    expect(limiter.take("k").allowed).toBe(false);

    time = 1_000_000;
    for (let i = 0; i < 3; i += 1) {
      expect(limiter.take("k").allowed).toBe(true);
    }
    expect(limiter.take("k").allowed).toBe(false);
  });

  it("keeps separate buckets per key", () => {
    const limiter = new TokenBucketLimiter({ capacity: 1, refillPerSecond: 1, now: () => 0 });
    expect(limiter.take("a").allowed).toBe(true);
    expect(limiter.take("a").allowed).toBe(false);
    expect(limiter.take("b").allowed).toBe(true);
  });

  it("validates its options", () => {
    expect(() => new TokenBucketLimiter({ capacity: 0, refillPerSecond: 1 })).toThrow(RangeError);
    expect(() => new TokenBucketLimiter({ capacity: 1, refillPerSecond: 0 })).toThrow(RangeError);
  });
});

describe("rateLimit middleware", () => {
  it("answers 429 with Retry-After once the bucket is empty", async () => {
    const app = createApp({ checkDb: () => true });
    app.use(
      "/api/limited",
      rateLimit(new TokenBucketLimiter({ capacity: 1, refillPerSecond: 1 / 60 })),
    );
    app.get("/api/limited", (c) => c.json({ ok: true }));

    const first = await app.request("/api/limited");
    expect(first.status).toBe(200);

    const second = await app.request("/api/limited");
    expect(second.status).toBe(429);
    expect(Number(second.headers.get("retry-after"))).toBeGreaterThan(0);
  });
});
