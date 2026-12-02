import type { Hono } from "hono";
import type { ModelBackend } from "@hub/core";
import { readGpus as defaultReadGpus, type GpuInfo } from "@hub/backends";
import type { AppEnv } from "./types.js";

const MIB = 1024 * 1024;

export interface MonitorRoutesDeps {
  readonly backend: ModelBackend;
  readonly readGpus?: (() => Promise<readonly GpuInfo[]>) | undefined;
}

export function registerMonitorRoutes(app: Hono<AppEnv>, deps: MonitorRoutesDeps): void {
  const readGpus = deps.readGpus ?? defaultReadGpus;

  app.get("/api/monitor", async (c) => {
    const [running, gpus] = await Promise.all([
      deps.backend.listRunning().catch(() => []),
      readGpus().catch(() => []),
    ]);
    const gpu = gpus[0] ?? null;
    const ollamaVramMib = running.reduce((sum, model) => sum + model.sizeVramBytes, 0) / MIB;

    return c.json({
      gpu,
      /** VRAM in use by things other than Ollama's loaded models. */
      othersUsedMib: gpu === null ? null : Math.max(0, Math.round(gpu.usedMib - ollamaVramMib)),
      loaded: running.map((model) => ({
        name: model.name,
        sizeBytes: model.sizeBytes,
        sizeVramBytes: model.sizeVramBytes,
        gpuPercent:
          model.sizeBytes > 0 ? Math.round((model.sizeVramBytes / model.sizeBytes) * 100) : 0,
        expiresAt: model.expiresAt ?? null,
      })),
    });
  });
}
