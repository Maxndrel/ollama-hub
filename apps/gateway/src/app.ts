import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { cors } from "hono/cors";
import type {
  AgentRepo,
  BackendHealth,
  ChatService,
  JobQueue,
  ModelBackend,
  ModelSettingsRepo,
} from "@hub/core";
import { bearerAuth } from "./auth.js";
import { describeError, errorBody, toApiError } from "./errors.js";
import { silentLogger, type Logger } from "./logger.js";
import type { TokenBucketLimiter } from "./rate-limit.js";
import type { GpuInfo } from "@hub/backends";
import { registerAgentRoutes } from "./agents-routes.js";
import type { ToolRegistry } from "@hub/tools";
import { registerModelRoutes } from "./models-routes.js";
import { registerMonitorRoutes } from "./monitor-routes.js";
import {
  registerRunRoutes,
  type RunControl,
  type RunReader,
  type ApprovalDecider,
} from "./runs-routes.js";
import { registerToolRoutes } from "./tools-routes.js";
import { registerChatRoutes } from "./routes.js";
import type { AppEnv } from "./types.js";

export const GATEWAY_VERSION = "0.1.0";

const HEALTH_TIMEOUT_MS = 2000;
const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

export interface CreateAppOptions {
  readonly checkDb?: (() => boolean) | undefined;
  readonly backend?: ModelBackend | undefined;
  /** When set, every /api/* route requires this bearer token. */
  readonly authToken?: string | undefined;
  readonly corsOrigins?: readonly string[] | undefined;
  readonly logger?: Logger | undefined;
  /** Chat routes are registered only when both `chat` and `queue` are given. */
  readonly chat?: ChatService | undefined;
  readonly queue?: JobQueue | undefined;
  readonly chatLimiter?: TokenBucketLimiter | undefined;
  readonly maxBodyBytes?: number | undefined;
  readonly heartbeatMs?: number | undefined;
  /** Context size used for fit estimates. Defaults to 4096. */
  readonly numCtx?: number | undefined;
  /** Registers /api/models/settings and adds per-model settings to GET /api/models. */
  readonly modelSettings?: Pick<ModelSettingsRepo, "list" | "upsert" | "delete"> | undefined;
  /** Test seam for reading GPU memory. Defaults to nvidia-smi. */
  readonly readGpus?: (() => Promise<readonly GpuInfo[]>) | undefined;
  /** Agent routes are registered only when both `agents` and `userId` are given. */
  readonly agents?: AgentRepo | undefined;
  readonly userId?: string | undefined;
  /** Registers GET /api/tools and validates agent tool names. */
  readonly tools?: ToolRegistry | undefined;
  /** Run routes are registered only when both `runner` and `runs` are given. */
  readonly runner?: RunControl | undefined;
  readonly runs?: RunReader | undefined;
  readonly approvals?: ApprovalDecider | undefined;
  /** Folder with the built web app. When set, the gateway serves it and falls back to index.html. */
  readonly webRoot?: string | undefined;
}

async function healthWithin(backend: ModelBackend, ms: number): Promise<BackendHealth> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<BackendHealth>((resolve) => {
    timer = setTimeout(() => {
      resolve({ ok: false });
    }, ms);
  });
  try {
    return await Promise.race([backend.health(), timeout]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

function overallStatus(dbOk: boolean, ollamaOk: boolean | undefined): "ok" | "degraded" | "error" {
  if (!dbOk) {
    return "error";
  }
  return ollamaOk === false ? "degraded" : "ok";
}

async function describeBackend(backend: ModelBackend): Promise<Record<string, unknown>> {
  const health = await healthWithin(backend, HEALTH_TIMEOUT_MS);
  if (!health.ok) {
    return { ok: false, running: [] };
  }
  let running: Awaited<ReturnType<ModelBackend["listRunning"]>> = [];
  try {
    running = await backend.listRunning();
  } catch {
    // status stays useful even if the running-model list fails
  }
  return { ok: true, version: health.version, running };
}

function isServerPath(path: string): boolean {
  return path === "/health" || path === "/api" || path.startsWith("/api/");
}

const FILE_EXTENSION = /\.[A-Za-z0-9]+$/;

export function createApp(options: CreateAppOptions = {}): Hono<AppEnv> {
  const logger = options.logger ?? silentLogger;
  const corsOrigins = options.corsOrigins ?? [];
  const app = new Hono<AppEnv>();
  const indexHtml =
    options.webRoot === undefined
      ? undefined
      : readFileSync(join(options.webRoot, "index.html"), "utf8");

  app.use("*", async (c, next) => {
    const incoming = c.req.header("x-request-id");
    const id =
      incoming !== undefined && REQUEST_ID_PATTERN.test(incoming) ? incoming : randomUUID();
    c.set("requestId", id);
    c.header("X-Request-Id", id);
    await next();
    c.header("X-Content-Type-Options", "nosniff");
  });

  app.use("*", async (c, next) => {
    const started = performance.now();
    await next();
    // For streaming replies this measures time to first byte, not the whole stream.
    const fields = {
      requestId: c.get("requestId"),
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      durationMs: Math.round(performance.now() - started),
    };
    if (c.req.path === "/health") {
      logger.debug("request", fields);
    } else {
      logger.info("request", fields);
    }
  });

  if (corsOrigins.length > 0) {
    app.use(
      "/api/*",
      cors({
        origin: [...corsOrigins],
        allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allowHeaders: ["Authorization", "Content-Type", "X-Request-Id"],
        exposeHeaders: ["X-Request-Id", "X-Conversation-Id", "Retry-After"],
        maxAge: 600,
      }),
    );
  }

  app.use("/api/*", async (c, next) => {
    await next();
    c.header("Cache-Control", "no-store");
  });

  if (options.authToken !== undefined) {
    app.use("/api/*", bearerAuth(options.authToken));
  }

  app.get("/health", async (c) => {
    const dbOk = options.checkDb?.() ?? false;
    const ollamaOk =
      options.backend === undefined
        ? undefined
        : (await healthWithin(options.backend, HEALTH_TIMEOUT_MS)).ok;
    const body = {
      status: overallStatus(dbOk, ollamaOk),
      version: GATEWAY_VERSION,
      db: dbOk ? "ok" : "error",
      ...(ollamaOk === undefined ? {} : { ollama: ollamaOk ? "ok" : "error" }),
    };
    return c.json(body, dbOk ? 200 : 503);
  });

  app.get("/api/status", async (c) => {
    const dbOk = options.checkDb?.() ?? false;
    const ollama =
      options.backend === undefined ? undefined : await describeBackend(options.backend);
    return c.json({
      version: GATEWAY_VERSION,
      db: dbOk ? "ok" : "error",
      ...(ollama === undefined ? {} : { ollama }),
      ...(options.queue === undefined ? {} : { queue: options.queue.stats() }),
    });
  });

  if (options.chat !== undefined && options.queue !== undefined) {
    registerChatRoutes(app, {
      chat: options.chat,
      queue: options.queue,
      logger,
      limiter: options.chatLimiter,
      maxBodyBytes: options.maxBodyBytes,
      heartbeatMs: options.heartbeatMs,
    });
  }

  if (options.backend !== undefined) {
    registerModelRoutes(app, {
      backend: options.backend,
      numCtx: options.numCtx ?? 4096,
      modelSettings: options.modelSettings,
      readGpus: options.readGpus,
      logger,
      maxBodyBytes: options.maxBodyBytes,
      heartbeatMs: options.heartbeatMs,
    });
  }

  if (options.backend !== undefined) {
    registerMonitorRoutes(app, { backend: options.backend, readGpus: options.readGpus });
  }

  if (options.agents !== undefined && options.userId !== undefined) {
    registerAgentRoutes(app, {
      agents: options.agents,
      userId: options.userId,
      tools: options.tools,
      maxBodyBytes: options.maxBodyBytes,
    });
  }

  if (options.runner !== undefined && options.runs !== undefined) {
    registerRunRoutes(app, {
      runner: options.runner,
      runs: options.runs,
      approvals: options.approvals,
      logger,
      maxBodyBytes: options.maxBodyBytes,
      heartbeatMs: options.heartbeatMs,
    });
  }

  if (options.tools !== undefined) {
    registerToolRoutes(app, options.tools);
  }

  if (options.webRoot !== undefined) {
    app.use(
      "*",
      serveStatic({
        root: relative(process.cwd(), options.webRoot) || ".",
        onFound: (path, c) => {
          // Built assets have hashed names. Everything else must be rechecked, so updates arrive.
          c.header(
            "Cache-Control",
            path.includes("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
          );
        },
      }),
    );
  }

  app.notFound((c) => {
    const path = c.req.path;
    if (
      indexHtml !== undefined &&
      c.req.method === "GET" &&
      !isServerPath(path) &&
      !FILE_EXTENSION.test(path)
    ) {
      c.header("Cache-Control", "no-cache");
      return c.html(indexHtml);
    }
    return c.json(
      { error: { code: "not_found", message: "Route not found", requestId: c.get("requestId") } },
      404,
    );
  });

  app.onError((error, c) => {
    const apiError = toApiError(error);
    const requestId = c.get("requestId");
    if (apiError.status >= 500) {
      logger.error("request failed", { requestId, path: c.req.path, ...describeError(error) });
    }
    for (const [name, value] of Object.entries(apiError.headers)) {
      c.header(name, value);
    }
    return c.json(errorBody(apiError, requestId), apiError.status);
  });

  return app;
}
