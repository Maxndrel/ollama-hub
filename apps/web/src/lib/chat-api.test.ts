import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./api";
import { streamChat, type StreamEvent } from "./chat-api";

function sseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "Content-Type": "text/event-stream", "X-Conversation-Id": "abc-123" },
  });
}

describe("streamChat", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reports the conversation id and emits events across chunk boundaries", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          sseResponse([
            'event: conversation\ndata: {"type":"conversation","created":true}\n\nevent: sta',
            'rted\ndata: {"type":"started"}\n\n: keepalive\n\n',
            'event: content\ndata: {"type":"content","delta":"Hi"}\n\n',
          ]),
        ),
      ),
    );

    const events: StreamEvent[] = [];
    const ids: (string | null)[] = [];
    await streamChat({
      message: "hello",
      conversationId: null,
      signal: new AbortController().signal,
      onResponse: (id) => ids.push(id),
      onEvent: (event) => events.push(event),
    });

    expect(ids).toEqual(["abc-123"]);
    expect(events.map((event) => event.type)).toEqual(["conversation", "started", "content"]);
  });

  it("throws an ApiError carrying the gateway's status on a refusal", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          new Response(
            JSON.stringify({
              error: { code: "rate_limited", message: "Slow down", requestId: "r" },
            }),
            { status: 429, headers: { "Content-Type": "application/json" } },
          ),
        ),
      ),
    );

    await expect(
      streamChat({
        message: "hello",
        conversationId: null,
        signal: new AbortController().signal,
        onResponse: () => undefined,
        onEvent: () => undefined,
      }),
    ).rejects.toSatisfy((error: unknown) => error instanceof ApiError && error.status === 429);
  });
});
