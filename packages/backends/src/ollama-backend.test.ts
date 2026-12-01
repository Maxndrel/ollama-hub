import { describe, expect, it, vi, type Mock } from "vitest";
import { z } from "zod";
import {
  BackendOverloadedError,
  BackendProtocolError,
  BackendUnavailableError,
  ModelNotFoundError,
  RequestAbortedError,
  type ChatEvent,
} from "@hub/core";
import { OllamaBackend } from "./ollama-backend.js";

const BASE_URL = "http://127.0.0.1:11434";
const USER_MESSAGE = [{ role: "user", content: "hi" }] as const;

function ndjsonResponse(parts: readonly string[], status = 200): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of parts) {
        controller.enqueue(encoder.encode(part));
      }
      controller.close();
    },
  });
  return new Response(stream, { status });
}

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function backendWith(fetchMock: Mock<typeof fetch>): OllamaBackend {
  return new OllamaBackend({ baseUrl: BASE_URL, fetch: fetchMock });
}

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const items: T[] = [];
  for await (const item of iterable) {
    items.push(item);
  }
  return items;
}

const sentBodySchema = z.object({
  model: z.string(),
  stream: z.boolean(),
  think: z.boolean().optional(),
});

function sentBody(fetchMock: Mock<typeof fetch>): z.infer<typeof sentBodySchema> {
  const body = fetchMock.mock.calls[0]?.[1]?.body;
  if (typeof body !== "string") {
    throw new Error("expected the request to have a string body");
  }
  return sentBodySchema.parse(JSON.parse(body));
}

describe("OllamaBackend.chat", () => {
  it("streams thinking, content and metrics across mid-line chunk boundaries", async () => {
    const line1 = JSON.stringify({ message: { content: "", thinking: "hm" }, done: false });
    const line2 = JSON.stringify({ message: { content: "Hello" }, done: false });
    const line3 = JSON.stringify({
      message: { content: "" },
      done: true,
      done_reason: "stop",
      total_duration: 2_000_000_000,
      load_duration: 500_000_000,
      prompt_eval_count: 10,
      eval_count: 20,
      eval_duration: 1_000_000_000,
    });
    const payload = `${line1}\n${line2}\n${line3}\n`;
    const cut = Math.floor(line1.length / 2);
    const parts = [
      payload.slice(0, cut),
      payload.slice(cut, line1.length + 5),
      payload.slice(line1.length + 5),
    ];

    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValueOnce(ndjsonResponse(parts));

    const events = await collect(
      backendWith(fetchMock).chat({ model: "m", messages: USER_MESSAGE, think: false }),
    );

    expect(events).toEqual<ChatEvent[]>([
      { type: "thinking", delta: "hm" },
      { type: "content", delta: "Hello" },
      {
        type: "done",
        doneReason: "stop",
        metrics: {
          promptTokens: 10,
          completionTokens: 20,
          totalDurationMs: 2000,
          loadDurationMs: 500,
          tokensPerSecond: 20,
        },
      },
    ]);
    expect(sentBody(fetchMock)).toMatchObject({ model: "m", stream: true, think: false });
  });

  it("emits a tool_calls event", async () => {
    const toolChunk = JSON.stringify({
      message: {
        tool_calls: [{ function: { name: "get_time", arguments: { tz: "UTC" } } }],
      },
      done: false,
    });
    const doneChunk = JSON.stringify({ done: true, done_reason: "stop" });
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValueOnce(ndjsonResponse([`${toolChunk}\n${doneChunk}\n`]));

    const events = await collect(
      backendWith(fetchMock).chat({ model: "m", messages: USER_MESSAGE }),
    );

    expect(events[0]).toEqual({
      type: "tool_calls",
      calls: [{ name: "get_time", arguments: { tz: "UTC" } }],
    });
  });

  it("maps HTTP 404 to ModelNotFoundError", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: "model 'nope' not found" }, 404));

    await expect(
      collect(backendWith(fetchMock).chat({ model: "nope", messages: USER_MESSAGE })),
    ).rejects.toBeInstanceOf(ModelNotFoundError);
  });

  it("maps HTTP 503 to BackendOverloadedError", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: "server busy" }, 503));

    await expect(
      collect(backendWith(fetchMock).chat({ model: "m", messages: USER_MESSAGE })),
    ).rejects.toBeInstanceOf(BackendOverloadedError);
  });

  it("maps a connection failure to BackendUnavailableError", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));

    await expect(
      collect(backendWith(fetchMock).chat({ model: "m", messages: USER_MESSAGE })),
    ).rejects.toBeInstanceOf(BackendUnavailableError);
  });

  it("fails when the stream ends without a done message", async () => {
    const line = JSON.stringify({ message: { content: "partial" }, done: false });
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValueOnce(ndjsonResponse([`${line}\n`]));

    await expect(
      collect(backendWith(fetchMock).chat({ model: "m", messages: USER_MESSAGE })),
    ).rejects.toBeInstanceOf(BackendProtocolError);
  });

  it("maps an abort mid-stream to RequestAbortedError", async () => {
    const controller = new AbortController();
    const encoder = new TextEncoder();
    const fetchMock = vi.fn<typeof fetch>((_input, init) => {
      const stream = new ReadableStream<Uint8Array>({
        start(streamController) {
          const line = JSON.stringify({ message: { content: "a" }, done: false });
          streamController.enqueue(encoder.encode(`${line}\n`));
          init?.signal?.addEventListener("abort", () => {
            streamController.error(new DOMException("aborted", "AbortError"));
          });
        },
      });
      return Promise.resolve(new Response(stream));
    });

    const events: ChatEvent[] = [];
    const run = async (): Promise<void> => {
      const chat = backendWith(fetchMock).chat(
        { model: "m", messages: USER_MESSAGE },
        controller.signal,
      );
      for await (const event of chat) {
        events.push(event);
        controller.abort();
      }
    };

    await expect(run()).rejects.toBeInstanceOf(RequestAbortedError);
    expect(events).toHaveLength(1);
  });
});

describe("OllamaBackend management calls", () => {
  it("maps /api/tags into ModelInfo", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        models: [
          {
            name: "qwen3:1.7b",
            size: 1000,
            modified_at: "2026-11-30T14:09:04Z",
            details: { family: "qwen3", parameter_size: "1.7B", quantization_level: "Q4_K_M" },
          },
        ],
      }),
    );

    const models = await backendWith(fetchMock).listModels();

    expect(models).toEqual([
      {
        name: "qwen3:1.7b",
        sizeBytes: 1000,
        parameterSize: "1.7B",
        quantization: "Q4_K_M",
        family: "qwen3",
        modifiedAt: Date.parse("2026-11-30T14:09:04Z"),
      },
    ]);
  });

  it("reports unhealthy instead of throwing when Ollama is down", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));

    expect(await backendWith(fetchMock).health()).toEqual({ ok: false });
  });
});
