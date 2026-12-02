import { describe, expect, it } from "vitest";
import type { ModelBackend } from "@hub/core";
import { createApp } from "./app.js";

const GIB = 1024 ** 3;

function fakeBackend(running: Awaited<ReturnType<ModelBackend["listRunning"]>>): ModelBackend {
  return {
    health: () => Promise.resolve({ ok: true }),
    listModels: () => Promise.resolve([]),
    listRunning: () => Promise.resolve(running),
    showModel: (name) => Promise.resolve({ name, capabilities: [] }),
    chat: () => {
      throw new Error("not used");
    },
    pullModel: () => {
      throw new Error("not used");
    },
    deleteModel: () => Promise.resolve(),
  };
}

const gpu = { name: "Test GPU", totalMib: 4096, usedMib: 1701, freeMib: 2334, temperatureC: 44 };

interface MonitorBody {
  gpu: { name: string } | null;
  othersUsedMib: number | null;
  loaded: { name: string; gpuPercent: number }[];
}

describe("GET /api/monitor", () => {
  it("reports loaded models, GPU share and VRAM used by others", async () => {
    const app = createApp({
      backend: fakeBackend([{ name: "m:1b", sizeBytes: 2 * GIB, sizeVramBytes: 1 * GIB }]),
      readGpus: () => Promise.resolve([gpu]),
    });
    const res = await app.request("/api/monitor");
    expect(res.status).toBe(200);
    const body = (await res.json()) as MonitorBody;
    expect(body.gpu?.name).toBe("Test GPU");
    expect(body.loaded[0]?.gpuPercent).toBe(50);
    expect(body.othersUsedMib).toBe(677);
  });

  it("still answers when there is no GPU and nothing is loaded", async () => {
    const app = createApp({ backend: fakeBackend([]), readGpus: () => Promise.resolve([]) });
    const body = (await (await app.request("/api/monitor")).json()) as MonitorBody;
    expect(body.gpu).toBeNull();
    expect(body.othersUsedMib).toBeNull();
    expect(body.loaded).toEqual([]);
  });
});
