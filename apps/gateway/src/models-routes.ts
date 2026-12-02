import type { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { ModelNotFoundError, assessFit, usedByOthers, type ModelBackend } from "@hub/core";
import { readGpus as defaultReadGpus, type GpuInfo } from "@hub/backends";
import { ApiError } from "./errors.js";
import { silentLogger, type Logger } from "./logger.js";
import { readJsonBody } from "./request-body.js";
import type { AppEnv } from "./types.js";

const MIB = 1024 * 1024;
const DEFAULT_MAX_BODY_BYTES = 65_536;
const DEFAULT_HEARTBEAT_MS = 15_000;

const modelNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/, "Invalid model name");
const nameQuerySchema = z.object({ name: modelNameSchema });
const pullBodySchema = z.object({ name: modelNameSchema });

export interface ModelRoutesDeps {
  readonly backend: ModelBackend;
  readonly numCtx: number;
  readonly readGpus?: (() => Promise<readonly GpuInfo[]>) | undefined;
  readonly logger?: Logger | undefined;
  readonly maxBodyBytes?: number | undefined;
  readonly heartbeatMs?: number | undefined;
}

export function registerModelRoutes(app: Hono<AppEnv>, deps: ModelRoutesDeps): void {
  const logger = deps.logger ?? silentLogger;
  const readGpus = deps.readGpus ?? defaultReadGpus;
  const maxBodyBytes = deps.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const heartbeatMs = deps.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
  let pullActive = false;

  app.get("/api/models", async (c) => {
    const [models, running, gpus] = await Promise.all([
      deps.backend.listModels(),
      deps.backend.listRunning().catch(() => []),
      readGpus().catch(() => []),
    ]);
    const gpu = gpus[0];
    const ollamaVram = running.reduce((sum, model) => sum + model.sizeVramBytes, 0);
    const others = gpu === undefined ? 0 : usedByOthers(gpu.usedMib * MIB, ollamaVram);

    return c.json({
      numCtx: deps.numCtx,
      gpu: gpu ?? null,
      models: models.map((model) => {
        const loaded = running.find((r) => r.name === model.name);
        const fit =
          gpu === undefined
            ? null
            : assessFit({
                modelSizeBytes: model.sizeBytes,
                numCtx: deps.numCtx,
                gpuTotalBytes: gpu.totalMib * MIB,
                gpuUsedByOthersBytes: others,
              });
        return {
          ...model,
          running: loaded !== undefined,
          sizeVramBytes: loaded?.sizeVramBytes ?? null,
          fit,
        };
      }),
    });
  });

  app.get("/api/models/details", async (c) => {
    const { name } = nameQuerySchema.parse(c.req.query());
    return c.json(await deps.backend.showModel(name));
  });

  app.delete("/api/models", async (c) => {
    const { name } = nameQuerySchema.parse(c.req.query());
    await deps.backend.deleteModel(name);
    logger.info("model deleted", { requestId: c.get("requestId"), model: name });
    return c.body(null, 204);
  });

  app.post("/api/models/pull", async (c) => {
    const { name } = await readJsonBody(c.req.raw, pullBodySchema, maxBodyBytes);
    if (pullActive) {
      throw new ApiError(409, "pull_in_progress", "Another download is already running");
    }
    pullActive = true;
    const requestId = c.get("requestId");
    c.header("X-Accel-Buffering", "no");

    return streamSSE(c, async (stream) => {
      const controller = new AbortController();
      stream.onAbort(() => {
        controller.abort();
      });
      const heartbeat = setInterval(() => {
        void stream.write(": keepalive\n\n").catch(() => undefined);
      }, heartbeatMs);

      try {
        for await (const progress of deps.backend.pullModel(name, controller.signal)) {
          if (stream.aborted) {
            break;
          }
          await stream.writeSSE({ event: "progress", data: JSON.stringify(progress) });
        }
        if (!stream.aborted) {
          await stream.writeSSE({ event: "done", data: JSON.stringify({ name }) });
          logger.info("model pulled", { requestId, model: name });
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          const notFound = error instanceof ModelNotFoundError;
          logger.warn("model pull failed", {
            requestId,
            model: name,
            errorMessage: error instanceof Error ? error.message : "unknown",
          });
          const payload = {
            code: notFound ? "model_not_found" : "pull_failed",
            message: notFound ? "Model not found in the registry" : "The download failed",
          };
          await stream
            .writeSSE({ event: "error", data: JSON.stringify(payload) })
            .catch(() => undefined);
        }
      } finally {
        clearInterval(heartbeat);
        controller.abort();
        pullActive = false;
      }
    });
  });
}
