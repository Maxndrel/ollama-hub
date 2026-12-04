import { afterEach, describe, expect, it, vi } from "vitest";
import { listModels, pullModel, updateModelSettings, type PullProgress } from "./models-api";

function stubSse(text: string): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response(text, { status: 200 }))),
  );
}

describe("pullModel", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reports progress and resolves on done", async () => {
    stubSse(
      'event: progress\ndata: {"status":"pulling","completed":5,"total":10}\n\n' +
        'event: done\ndata: {"name":"x"}\n\n',
    );
    const seen: PullProgress[] = [];
    await pullModel({
      name: "x",
      signal: new AbortController().signal,
      onProgress: (p) => {
        seen.push(p);
      },
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.completed).toBe(5);
  });

  it("throws the server's error event", async () => {
    stubSse('event: error\ndata: {"code":"pull_failed","message":"The download failed"}\n\n');
    await expect(
      pullModel({ name: "x", signal: new AbortController().signal, onProgress: () => undefined }),
    ).rejects.toMatchObject({ code: "pull_failed" });
  });
});

function stubJson(body: unknown): { input: string; init: RequestInit | undefined }[] {
  const calls: { input: string; init: RequestInit | undefined }[] = [];
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    calls.push({ input, init });
    return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
  });
  return calls;
}

describe("model settings api", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reads settings and capabilities from the model list", async () => {
    stubJson({
      numCtx: 4096,
      gpu: null,
      models: [
        {
          name: "qwen3:1.7b",
          sizeBytes: 1,
          modifiedAt: 0,
          running: false,
          sizeVramBytes: null,
          fit: null,
          settings: {
            numCtx: 8192,
            thinkDefault: false,
            overrides: { numCtx: 8192, thinkDefault: null },
          },
          capabilities: ["completion", "tools", "thinking"],
          supportsTools: true,
          supportsThinking: true,
        },
      ],
    });
    const result = await listModels();
    expect(result.models[0]?.settings.overrides.numCtx).toBe(8192);
    expect(result.models[0]?.supportsThinking).toBe(true);
  });

  it("sends a PUT with the model name encoded and the changed fields only", async () => {
    const calls = stubJson({ model: "qwen3:1.7b", numCtx: 8192, thinkDefault: null, updatedAt: 1 });
    const saved = await updateModelSettings("qwen3:1.7b", { numCtx: 8192 });
    expect(saved.numCtx).toBe(8192);
    expect(calls[0]?.input).toBe("/api/models/settings?name=qwen3%3A1.7b");
    expect(calls[0]?.init?.method).toBe("PUT");
    expect(calls[0]?.init?.body).toBe(JSON.stringify({ numCtx: 8192 }));
  });
});
