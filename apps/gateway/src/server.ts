import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { OllamaBackend } from "@hub/backends";
import { DefaultChatService, InMemoryJobQueue } from "@hub/core";
import { pingDatabase, resolveDbPath, setupDatabase } from "@hub/db";
import {
  ToolRegistry,
  createCurrentTimeTool,
  createFetchUrlTool,
  createReadFileTool,
} from "@hub/tools";
import { GATEWAY_VERSION, createApp } from "./app.js";
import { ConfigError, EnvValidationError, parseGatewayEnv, requireAuthToken } from "./env.js";
import { describeError } from "./errors.js";
import { createLogger } from "./logger.js";
import { TokenBucketLimiter } from "./rate-limit.js";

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

function main(): void {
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
  ]);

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
    agents: database.storage.agents,
    userId: database.seed.defaultUser.id,
    tools,
  });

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

try {
  main();
} catch (error) {
  if (error instanceof EnvValidationError || error instanceof ConfigError) {
    process.stderr.write(`Configuration error: ${error.message}\n`);
    process.exitCode = 1;
  } else {
    throw error;
  }
}
