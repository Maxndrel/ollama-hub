import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { OllamaBackend } from "@hub/backends";
import {
  AgentRunner,
  DefaultChatService,
  InMemoryJobQueue,
  createModelSettingsResolver,
} from "@hub/core";
import { pingDatabase, resolveDbPath, setupDatabase } from "@hub/db";
import {
  ToolRegistry,
  createCurrentTimeTool,
  createFetchUrlTool,
  createReadFileTool,
  createWriteNoteTool,
} from "@hub/tools";
import { GATEWAY_VERSION, createApp } from "./app.js";
import { ApprovalBroker } from "./approval-broker.js";
import { ConfigError, EnvValidationError, parseGatewayEnv, requireAuthToken } from "./env.js";
import { describeError } from "./errors.js";
import { createLogger } from "./logger.js";
import { TokenBucketLimiter } from "./rate-limit.js";
import { createRunToolExecutor } from "./tool-executor.js";

/** Loads <repo>/.env if present. Variables already set in the environment win. */
function loadDotEnv(): void {
  const path = fileURLToPath(new URL("../../../.env", import.meta.url));
  try {
    process.loadEnvFile(path);
  } catch (error) {
    const missing = error instanceof Error && "code" in error && error.code === "ENOENT";
    if (!missing) {
      throw error;
    }
  }
}

async function main(): Promise<void> {
  loadDotEnv();
  const env = parseGatewayEnv(process.env);
  const authToken = requireAuthToken(env);
  const logger = createLogger(env.LOG_LEVEL);

  const dbPath = resolveDbPath(env.DB_PATH);
  const database = setupDatabase({ dbPath, ollamaUrl: env.OLLAMA_URL });
  const backend = new OllamaBackend({
    baseUrl: env.OLLAMA_URL,
    requestTimeoutMs: env.OLLAMA_TIMEOUT_MS,
  });

  const resolveSettings = createModelSettingsResolver({
    settings: database.storage.modelSettings,
    backend,
    defaults: { numCtx: env.NUM_CTX, think: false },
  });

  // One lane: matches OLLAMA_NUM_PARALLEL=1, so the GPU never runs two replies at once.
  const queue = new InMemoryJobQueue({
    concurrency: 1,
    maxQueued: env.QUEUE_MAX,
    defaultTimeoutMs: env.JOB_TIMEOUT_MS,
  });
  const chat = new DefaultChatService({
    backend,
    queue,
    storage: database.storage,
    userId: database.seed.defaultUser.id,
    defaultModel: env.DEFAULT_MODEL,
    numCtx: env.NUM_CTX,
    replyReserve: env.REPLY_RESERVE,
    resolveSettings,
    onError: (error, context) => {
      logger.error("chat failed unexpectedly", {
        conversationId: context.conversationId,
        ...describeError(error),
      });
    },
  });

  const tools = new ToolRegistry([
    createCurrentTimeTool(),
    createReadFileTool({ root: resolveDbPath(env.TOOLS_SANDBOX_DIR) }),
    createFetchUrlTool(),
    createWriteNoteTool({ root: resolveDbPath(env.TOOLS_SANDBOX_DIR) }),
  ]);

  const approvals = new ApprovalBroker({ timeoutMs: env.APPROVAL_TIMEOUT_MS });

  const webRoot = env.WEB_DIST_DIR === undefined ? undefined : resolveDbPath(env.WEB_DIST_DIR);
  if (webRoot !== undefined && !existsSync(join(webRoot, "index.html"))) {
    throw new ConfigError(
      `WEB_DIST_DIR is set but ${join(webRoot, "index.html")} does not exist. Run: pnpm --filter @hub/web build`,
    );
  }

  const runner = new AgentRunner({
    backend,
    queue,
    agents: database.storage.agents,
    runs: database.storage.runs,
    tools: createRunToolExecutor(tools, (name, error) => {
      logger.error("tool failed unexpectedly", { tool: name, ...describeError(error) });
    }),
    numCtx: env.NUM_CTX,
    replyReserve: env.REPLY_RESERVE,
    resolveSettings,
    jobTimeoutMs: env.JOB_TIMEOUT_MS,
    approve: approvals.handler,
    timeZone: env.HUB_TIME_ZONE ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    onError: (error, context) => {
      logger.error("run failed unexpectedly", {
        runId: context.runId,
        ...describeError(error),
      });
    },
  });

  const app = createApp({
    checkDb: () => pingDatabase(database.sqlite),
    backend,
    authToken,
    corsOrigins: env.CORS_ORIGINS,
    logger,
    chat,
    queue,
    chatLimiter: new TokenBucketLimiter({
      capacity: env.CHAT_RATE_BURST,
      refillPerSecond: env.CHAT_RATE_PER_MINUTE / 60,
    }),
    maxBodyBytes: env.MAX_BODY_BYTES,
    numCtx: env.NUM_CTX,
    modelSettings: database.storage.modelSettings,
    agents: database.storage.agents,
    userId: database.seed.defaultUser.id,
    tools,
    runner,
    runs: database.storage.runs,
    approvals,
    webRoot,
  });

  // Runs left queued or running by a previous process can never finish. Fail them
  // before listening, so no request can see a stale "running" row.
  const interrupted = await database.storage.runs.failInterrupted(
    "The gateway restarted while this run was in progress.",
  );
  if (interrupted > 0) {
    logger.warn("marked interrupted runs as failed", { count: interrupted });
  }

  const server = serve(
    { fetch: app.fetch, hostname: "127.0.0.1", port: env.GATEWAY_PORT },
    (info) => {
      logger.info("gateway listening", {
        address: info.address,
        port: info.port,
        version: GATEWAY_VERSION,
        db: dbPath,
        model: env.DEFAULT_MODEL,
        numCtx: env.NUM_CTX,
      });
    },
  );

  let closing = false;
  function shutdown(signal: string): void {
    if (closing) {
      return;
    }
    closing = true;
    logger.info("shutting down", { signal });
    // Open streams can keep close() waiting, so force an exit eventually.
    const force = setTimeout(() => {
      logger.warn("forcing exit after timeout");
      process.exit(1);
    }, 10_000);
    force.unref();
    // Cancel running replies first: their streams then end and the server can close.
    void queue.close().then(() => {
      server.close(() => {
        database.close();
      });
    });
  }

  process.on("SIGINT", () => {
    shutdown("SIGINT");
  });
  process.on("SIGTERM", () => {
    shutdown("SIGTERM");
  });
}

main().catch((error: unknown) => {
  if (error instanceof EnvValidationError || error instanceof ConfigError) {
    process.stderr.write(`Configuration error: ${error.message}\n`);
    process.exitCode = 1;
  } else {
    throw error;
  }
});
