import { afterEach, describe, expect, it, vi } from "vitest";
import { pullModel, type PullProgress } from "./models-api";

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
