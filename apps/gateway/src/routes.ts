import type { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import type { ChatService, JobQueue } from "@hub/core";
import { entityIdSchema, sendMessageRequestSchema } from "@hub/shared";
import { ApiError } from "./errors.js";
import { silentLogger, type Logger } from "./logger.js";
import { TokenBucketLimiter, rateLimit } from "./rate-limit.js";
import { readJsonBody } from "./request-body.js";
import type { AppEnv } from "./types.js";

const DEFAULT_MAX_BODY_BYTES = 65_536;
/** Below typical proxy idle timeouts, and well inside a 30 s model load. */
const DEFAULT_HEARTBEAT_MS = 15_000;

const idParamSchema = z.object({ id: entityIdSchema });
const jobParamSchema = z.object({ jobId: z.string().min(1).max(100) });
const renameSchema = z.object({ title: z.string().trim().min(1).max(200) });
const pageQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export interface ChatRoutesDeps {
  readonly chat: ChatService;
  readonly queue: JobQueue;
  readonly logger?: Logger | undefined;
  readonly limiter?: TokenBucketLimiter | undefined;
  readonly maxBodyBytes?: number | undefined;
  readonly heartbeatMs?: number | undefined;
}

export function registerChatRoutes(app: Hono<AppEnv>, deps: ChatRoutesDeps): void {
  const logger = deps.logger ?? silentLogger;
  const maxBodyBytes = deps.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const heartbeatMs = deps.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
  const limiter = deps.limiter ?? new TokenBucketLimiter({ capacity: 20, refillPerSecond: 0.5 });

  app.post("/api/chat", rateLimit(limiter), async (c) => {
    const body = await readJsonBody(c.req.raw, sendMessageRequestSchema, maxBodyBytes);
    // Everything that can be refused (unknown conversation, message too large, queue
    // full) throws here, before any streaming starts, so it becomes a proper HTTP error.
    const run = await deps.chat.start(body);
    const requestId = c.get("requestId");

    c.header("X-Accel-Buffering", "no");
    c.header("X-Conversation-Id", run.conversationId);

    return streamSSE(c, async (stream) => {
      stream.onAbort(() => {
        run.cancel("The client disconnected");
      });
      const heartbeat = setInterval(() => {
        void stream.write(": keepalive\n\n").catch(() => undefined);
      }, heartbeatMs);

      try {
        for await (const event of run.events) {
          if (stream.aborted) {
            break;
          }
          await stream.writeSSE({ event: event.type, data: JSON.stringify(event) });
          if (event.type === "done") {
            logger.info("chat completed", {
              requestId,
              conversationId: run.conversationId,
              completionTokens: event.metrics.completionTokens,
              tokensPerSecond: Math.round(event.metrics.tokensPerSecond * 10) / 10,
              loadMs: event.metrics.loadDurationMs,
            });
          } else if (event.type === "error") {
            logger.warn("chat failed", {
              requestId,
              conversationId: run.conversationId,
              code: event.code,
            });
          }
        }
      } catch (error) {
        run.cancel("Writing to the client failed");
        logger.warn("chat stream write failed", {
          requestId,
          conversationId: run.conversationId,
          errorMessage: error instanceof Error ? error.message : "unknown",
        });
      } finally {
        clearInterval(heartbeat);
      }
    });
  });

  app.get("/api/conversations", async (c) => {
    const { limit, offset } = pageQuerySchema.parse(c.req.query());
    return c.json(await deps.chat.listConversations({ limit, offset }));
  });

  app.get("/api/conversations/:id", async (c) => {
    const { id } = idParamSchema.parse(c.req.param());
    return c.json(await deps.chat.getConversation(id));
  });

  app.patch("/api/conversations/:id", async (c) => {
    const { id } = idParamSchema.parse(c.req.param());
    const { title } = await readJsonBody(c.req.raw, renameSchema, maxBodyBytes);
    return c.json(await deps.chat.renameConversation(id, title));
  });

  app.delete("/api/conversations/:id", async (c) => {
    const { id } = idParamSchema.parse(c.req.param());
    await deps.chat.deleteConversation(id);
    return c.body(null, 204);
  });

  app.get("/api/queue", (c) => c.json({ ...deps.queue.stats(), jobs: deps.queue.list() }));

  app.post("/api/queue/:jobId/cancel", (c) => {
    const { jobId } = jobParamSchema.parse(c.req.param());
    if (deps.queue.get(jobId) === undefined) {
      throw new ApiError(404, "job_not_found", "Job not found");
    }
    return c.json({ cancelled: deps.queue.cancel(jobId, "Cancelled by the user") });
  });
}
