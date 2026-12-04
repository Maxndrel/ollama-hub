import { afterEach, describe, expect, it } from "vitest";
import type { ModelBackend } from "@hub/core";
import { setupDatabase } from "@hub/db";
import { createApp } from "./index.js";

const TOKEN = "test-token-0123456789abcdef";
const AUTH = { Authorization: `Bearer ${TOKEN}` };
const JSON_HEADERS = { ...AUTH, "Content-Type": "application/json" };

const CAPS: Record<string, readonly string[]> = {
  "qwen3:1.7b": ["completion", "tools", "thinking"],
  "llama3.2:1b": ["completion", "tools"],
};
const NAMES = [...Object.keys(CAPS), "mystery:1b"];

function fakeBackend(): ModelBackend {
  return {
    health: () => Promise.resolve({ ok: true }),
    listModels: () =>
      Promise.resolve(NAMES.map((name) => ({ name, sizeBytes: 1_000_000_000, modifiedAt: 0 }))),
    listRunning: () => Promise.resolve([]),
    showModel: (name) => {
      const capabilities = CAPS[name];
      return capabilities === undefined
        ? Promise.reject(new Error("unknown model"))
        : Promise.resolve({ name, capabilities });
    },
    chat: () => {
      throw new Error("chat is not used in this test");
    },
    pullModel: () => {
      throw new Error("pullModel is not used in this test");
    },
    deleteModel: () => Promise.resolve(),
  };
}

describe("model settings routes", () => {
  const cleanups: (() => void)[] = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
  });

  function setup(): ReturnType<typeof createApp> {
    const db = setupDatabase({ dbPath: ":memory:", ollamaUrl: "http://127.0.0.1:11434" });
    cleanups.push(() => {
      db.close();
    });
    return createApp({
      checkDb: () => true,
      authToken: TOKEN,
      backend: fakeBackend(),
      modelSettings: db.storage.modelSettings,
      numCtx: 4096,
      readGpus: () => Promise.resolve([]),
    });
  }

  function call(
    app: ReturnType<typeof createApp>,
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = JSON_HEADERS,
  ): Promise<Response> {
    return Promise.resolve(
      app.request(path, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
  }

  const url = (name: string): string => `/api/models/settings?name=${encodeURIComponent(name)}`;

  it("requires the bearer token", async () => {
    const app = setup();
    const response = await call(app, "GET", "/api/models/settings", undefined, {});
    expect(response.status).toBe(401);
  });

  it("starts empty", async () => {
    const app = setup();
    const response = await call(app, "GET", "/api/models/settings");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([]);
  });

  it("stores settings and lists them", async () => {
    const app = setup();
    const put = await call(app, "PUT", url("qwen3:1.7b"), { numCtx: 8192, thinkDefault: true });
    expect(put.status).toBe(200);
    expect(await put.json()).toMatchObject({ model: "qwen3:1.7b", numCtx: 8192, thinkDefault: true });

    const list: unknown = await (await call(app, "GET", "/api/models/settings")).json();
    expect(list).toMatchObject([{ model: "qwen3:1.7b", numCtx: 8192, thinkDefault: true }]);
  });

  it("keeps fields that are left out and clears fields set to null", async () => {
    const app = setup();
    await call(app, "PUT", url("m"), { numCtx: 8192, thinkDefault: true });
    const partial = await call(app, "PUT", url("m"), { thinkDefault: false });
    expect(await partial.json()).toMatchObject({ numCtx: 8192, thinkDefault: false });
    const cleared = await call(app, "PUT", url("m"), { numCtx: null });
    expect(await cleared.json()).toMatchObject({ numCtx: null, thinkDefault: false });
  });

  it("rejects a bad context size, a bad name and a missing name", async () => {
    const app = setup();
    expect((await call(app, "PUT", url("m"), { numCtx: 100 })).status).toBe(400);
    expect((await call(app, "PUT", url("m"), { numCtx: "big" })).status).toBe(400);
    expect((await call(app, "PUT", url("bad name!"), { numCtx: 4096 })).status).toBe(400);
    expect((await call(app, "PUT", "/api/models/settings", { numCtx: 4096 })).status).toBe(400);
  });

  it("deletes settings, and deleting twice is fine", async () => {
    const app = setup();
    await call(app, "PUT", url("m"), { numCtx: 4096 });
    expect((await call(app, "DELETE", url("m"))).status).toBe(204);
    expect((await call(app, "DELETE", url("m"))).status).toBe(204);
    expect(await (await call(app, "GET", "/api/models/settings")).json()).toEqual([]);
  });

  it("adds effective settings and capabilities to the model list", async () => {
    const app = setup();
    await call(app, "PUT", url("qwen3:1.7b"), { numCtx: 8192, thinkDefault: true });

    const body: unknown = await (await call(app, "GET", "/api/models")).json();
    expect(body).toMatchObject({
      numCtx: 4096,
      models: [
        {
          name: "qwen3:1.7b",
          settings: {
            numCtx: 8192,
            thinkDefault: true,
            overrides: { numCtx: 8192, thinkDefault: true },
          },
          supportsTools: true,
          supportsThinking: true,
        },
        {
          name: "llama3.2:1b",
          settings: {
            numCtx: 4096,
            thinkDefault: false,
            overrides: { numCtx: null, thinkDefault: null },
          },
          supportsTools: true,
          supportsThinking: false,
        },
        {
          name: "mystery:1b",
          capabilities: null,
          supportsTools: null,
          supportsThinking: null,
        },
      ],
    });
  });
});
