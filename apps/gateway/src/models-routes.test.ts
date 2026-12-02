import { describe, expect, it } from "vitest";
import type { ModelBackend } from "@hub/core";
import { createApp } from "./app.js";

const GIB = 1024 ** 3;

function fakeBackend(overrides: Partial<ModelBackend> = {}): ModelBackend {
  return {
    health: () => Promise.resolve({ ok: true, version: "0.0.0" }),
    listModels: () =>
      Promise.resolve([
        { name: "small:1b", sizeBytes: 1.3 * GIB, modifiedAt: 1 },
        { name: "big:8b", sizeBytes: 5.2 * GIB, modifiedAt: 2 },
      ]),
    listRunning: () =>
      Promise.resolve([{ name: "small:1b", sizeBytes: 1.6 * GIB, sizeVramBytes: 1.6 * GIB }]),
    showModel: (name) => Promise.resolve({ name, capabilities: ["completion"] }),
    chat: () => {
      throw new Error("not used");
    },
    pullModel: async function* () {
      await Promise.resolve();
      yield { status: "pulling", completed: 5, total: 10 };
      yield { status: "success" };
    },
    deleteModel: () => Promise.resolve(),
    ...overrides,
  };
}

const gpu = {
  name: "Test GPU",
  totalMib: 4096,
  usedMib: 1701,
  freeMib: 2334,
  temperatureC: 50,
};

function makeApp(backend: ModelBackend) {
  return createApp({
    backend,
    numCtx: 4096,
    readGpus: () => Promise.resolve([gpu]),
  });
}

describe("models routes", () => {
  it("lists models with running flag and fit level", async () => {
    const res = await makeApp(fakeBackend()).request("/api/models");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      gpu: { name: string } | null;
      models: { name: string; running: boolean; fit: { level: string } | null }[];
    };
    expect(body.gpu?.name).toBe("Test GPU");
    const small = body.models.find((m) => m.name === "small:1b");
    const big = body.models.find((m) => m.name === "big:8b");
    expect(small?.running).toBe(true);
    expect(small?.fit?.level).toBe("gpu");
    expect(big?.running).toBe(false);
    expect(big?.fit?.level).toBe("partial");
  });

  it("returns fit null when no GPU can be read", async () => {
    const app = createApp({
      backend: fakeBackend(),
      numCtx: 4096,
      readGpus: () => Promise.resolve([]),
    });
    const body = (await (await app.request("/api/models")).json()) as {
      gpu: unknown;
      models: { fit: unknown }[];
    };
    expect(body.gpu).toBeNull();
    expect(body.models.every((m) => m.fit === null)).toBe(true);
  });

  it("shows model details", async () => {
    const res = await makeApp(fakeBackend()).request("/api/models/details?name=small:1b");
    expect(res.status).toBe(200);
    expect(((await res.json()) as { name: string }).name).toBe("small:1b");
  });

  it("rejects a bad model name", async () => {
    const res = await makeApp(fakeBackend()).request("/api/models/details?name=../etc");
    expect(res.status).toBe(400);
  });

  it("deletes a model", async () => {
    const res = await makeApp(fakeBackend()).request("/api/models?name=small:1b", {
      method: "DELETE",
    });
    expect(res.status).toBe(204);
  });

  it("streams pull progress then done", async () => {
    const res = await makeApp(fakeBackend()).request("/api/models/pull", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "small:1b" }),
    });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("event: progress");
    expect(text).toContain("event: done");
  });

  it("reports a failed pull as an error event", async () => {
    const backend = fakeBackend({
      pullModel: async function* () {
        await Promise.resolve();
        yield { status: "pulling" };
        throw new Error("disk full");
      },
    });
    const res = await makeApp(backend).request("/api/models/pull", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "small:1b" }),
    });
    const text = await res.text();
    expect(text).toContain("event: error");
    expect(text).toContain("pull_failed");
    expect(text).not.toContain("disk full");
  });
});
