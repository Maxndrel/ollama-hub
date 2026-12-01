import type { Context, MiddlewareHandler } from "hono";
import { ApiError } from "./errors.js";
import type { AppEnv } from "./types.js";

export interface RateLimitDecision {
  readonly allowed: boolean;
  readonly retryAfterSeconds: number;
}

export interface TokenBucketOptions {
  /** Largest burst allowed. */
  readonly capacity: number;
  /** Tokens added per second. */
  readonly refillPerSecond: number;
  /** Idle buckets are pruned once more than this many keys exist. Default 1000. */
  readonly maxKeys?: number | undefined;
  /** Injectable clock for tests. */
  readonly now?: (() => number) | undefined;
}

interface Bucket {
  readonly tokens: number;
  readonly updatedAt: number;
}

export class TokenBucketLimiter {
  private readonly capacity: number;
  private readonly refillPerSecond: number;
  private readonly maxKeys: number;
  private readonly now: () => number;
  private readonly buckets = new Map<string, Bucket>();

  public constructor(options: TokenBucketOptions) {
    if (!Number.isFinite(options.capacity) || options.capacity < 1) {
      throw new RangeError("capacity must be a number >= 1");
    }
    if (!Number.isFinite(options.refillPerSecond) || options.refillPerSecond <= 0) {
      throw new RangeError("refillPerSecond must be a number > 0");
    }
    this.capacity = options.capacity;
    this.refillPerSecond = options.refillPerSecond;
    this.maxKeys = options.maxKeys ?? 1000;
    this.now = options.now ?? ((): number => Date.now());
  }

  /** Spends one token for `key` if available. */
  public take(key: string): RateLimitDecision {
    const now = this.now();
    const existing = this.buckets.get(key);
    const tokens = existing === undefined ? this.capacity : this.refilled(existing, now);
    if (tokens >= 1) {
      this.buckets.set(key, { tokens: tokens - 1, updatedAt: now });
      this.prune(now);
      return { allowed: true, retryAfterSeconds: 0 };
    }
    this.buckets.set(key, { tokens, updatedAt: now });
    const secondsUntilToken = Math.ceil((1 - tokens) / this.refillPerSecond);
    return { allowed: false, retryAfterSeconds: Math.max(1, secondsUntilToken) };
  }

  private refilled(bucket: Bucket, now: number): number {
    const elapsedSeconds = Math.max(0, now - bucket.updatedAt) / 1000;
    return Math.min(this.capacity, bucket.tokens + elapsedSeconds * this.refillPerSecond);
  }

  private prune(now: number): void {
    if (this.buckets.size <= this.maxKeys) {
      return;
    }
    for (const [key, bucket] of this.buckets) {
      if (this.refilled(bucket, now) >= this.capacity) {
        this.buckets.delete(key);
      }
    }
  }
}

/** Default key is shared by all requests: this gateway has a single shared token. */
export function rateLimit(
  limiter: TokenBucketLimiter,
  keyOf: (c: Context<AppEnv>) => string = () => "global",
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const decision = limiter.take(keyOf(c));
    if (!decision.allowed) {
      throw new ApiError(429, "rate_limited", "Too many requests. Slow down.", {
        "Retry-After": String(decision.retryAfterSeconds),
      });
    }
    await next();
  };
}
