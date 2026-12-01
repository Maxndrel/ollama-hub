import { createHash, timingSafeEqual } from "node:crypto";
import type { MiddlewareHandler } from "hono";
import { ApiError } from "./errors.js";
import type { AppEnv } from "./types.js";

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

/**
 * Bearer-token check. Both sides are hashed first so the comparison is
 * constant-time regardless of the supplied token's length.
 */
export function bearerAuth(token: string): MiddlewareHandler<AppEnv> {
  const expected = digest(token);
  return async (c, next) => {
    const header = c.req.header("authorization");
    const supplied = header === undefined ? undefined : /^Bearer\s+(\S+)\s*$/i.exec(header)?.[1];
    if (supplied === undefined || !timingSafeEqual(digest(supplied), expected)) {
      throw new ApiError(401, "unauthorized", "Missing or invalid bearer token", {
        "WWW-Authenticate": 'Bearer realm="ollama-hub"',
      });
    }
    await next();
  };
}
