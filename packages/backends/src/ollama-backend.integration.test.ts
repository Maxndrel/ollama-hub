import { describe, expect, it } from "vitest";
import { RequestAbortedError, type ChatEvent } from "@hub/core";
import { OllamaBackend } from "./ollama-backend.js";

const enabled = process.env["OLLAMA_INTEGRATION"] === "1";
const baseUrl = process.env["OLLAMA_URL"] ?? "http://127.0.0.1:11434";

describe.skipIf(!enabled)("OllamaBackend against a live Ollama", () => {
  const backend = new OllamaBackend({ baseUrl });

  it("is healthy and lists models", async () => {
    expect((await backend.health()).ok).toBe(true);
    const models = await backend.listModels();
    expect(models.length).toBeGreaterThan(0);
  });

  it("streams a short reply from qwen3:0.6b", async () => {
    const events: ChatEvent[] = [];
    for await (const event of backend.chat({
      model: "qwen3:0.6b",
      messages: [{ role: "user", content: "Say hi." }],
      think: false,
      options: { numCtx: 2048, numPredict: 24 },
    })) {
      events.push(event);
    }
    expect(events.at(-1)?.type).toBe("done");
  }, 120_000);

  it("aborts a streaming chat", async () => {
    const controller = new AbortController();
    const run = async (): Promise<void> => {
      for await (const event of backend.chat(
        {
          model: "qwen3:0.6b",
          messages: [{ role: "user", content: "Count from 1 to 200." }],
          think: false,
          options: { numCtx: 2048 },
        },
        controller.signal,
      )) {
        expect(event.type).not.toBe("done");
        controller.abort();
      }
    };
    await expect(run()).rejects.toBeInstanceOf(RequestAbortedError);
  }, 120_000);
});
