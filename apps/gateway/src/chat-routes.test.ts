import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  DefaultChatService,
  InMemoryJobQueue,
  type ChatEvent,
  type ChatRequest,
  type ModelBackend,
} from "@hub/core";
import { setupDatabase } from "@hub/db";
import { chatStreamEventSchema } from "@hub/shared";
import { TokenBucketLimiter, createApp } from "./index.js";

const TOKEN = "test-token-0123456789abcdef";
const AUTH = { Authorization: `Bearer ${TOKEN}` };
const JSON_HEADERS = { ...AUTH, "Content-Type": "application/json" };

const errorEnvelope = z.object({
  error: z.object({ code: z.string(), message: z.string(), requestId: z.string() }),
});

const DONE: ChatEvent = {
  type: "done",
  doneReason: "stop",
  metrics: {
    promptTokens: 5,
    completionTokens: 2,
    totalDurationMs: 1000,
    loadDurationMs: 200,
    tokensPerSecond: 20,
  },
};

function scripted(
  parts: readonly string[],
  delayMs = 0,
): (request: ChatRequest) => AsyncIterable<ChatEvent> {
  return async function* (): AsyncGenerator<ChatEvent> {
    if (delayMs > 0) {
      await new Promise((resolve) => {
        setTimeout(resolve, delayMs);
      });
    }
    for (const delta of parts) {
      await Promise.resolve();
      yield { type: "content", delta };
    }
    yield DONE;
  };
}

interface SetupOptions {
  readonly chatLimiter?: TokenBucketLimiter;
  readonly heartbeatMs?: number;
  readonly maxBodyBytes?: number;
}

function parseSse(text: string): { event: string; data: unknown }[] {
  const events: { event: string; data: unknown }[] = [];
  for (const block of text.split("\n\n")) {
    let event: string | undefined;
    let data: string | undefined;
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) {
        event = line.slice("event:".length).trim();
      } else if (line.startsWith("data:")) {
        data = line.slice("data:".length).trim();
      }
    }
    if (event !== undefined && data !== undefined) {
      const parsed: unknown = JSON.parse(data);
      events.push({ event, data: parsed });
    }
  }
  return events;
}

describe("chat routes", () => {
  const cleanups: (() => Promise<void>)[] = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
  });

  function setup(
    script: (request: ChatRequest) => AsyncIterable<ChatEvent>,
    options: SetupOptions = {},
  ): ReturnType<typeof createApp> {
    const db = setupDatabase({ dbPath: ":memory:", ollamaUrl: "http://127.0.0.1:11434" });
    const queue = new InMemoryJobQueue({ concurrency: 1, maxQueued: 4, defaultTimeoutMs: null });
    cleanups.push(async () => {
      await queue.close();
      db.close();
    });

    const backend: ModelBackend = {
      health: () => Promise.resolve({ ok: true }),
      listModels: () => Promise.resolve([]),
      listRunning: () => Promise.resolve([]),
      showModel: () => Promise.reject(new Error("showModel is not used in this test")),
      chat: (request) => script(request),
      pullModel: () => {
        throw new Error("pullModel is not used in this test");
      },
      deleteModel: () => Promise.resolve(),
    };
    const chat = new DefaultChatService({
      backend,
      queue,
      storage: db.storage,
      userId: db.seed.defaultUser.id,
      defaultModel: "qwen3:1.7b",
      numCtx: 4096,
      replyReserve: 1024,
    });
    return createApp({ checkDb: () => true, authToken: TOKEN, chat, queue, ...options });
  }

  function postChat(app: ReturnType<typeof createApp>, body: unknown): Promise<Response> {
    return Promise.resolve(
      app.request("/api/chat", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify(body),
      }),
    );
  }

  it("streams the reply as server-sent events that match the shared protocol", async () => {
    const app = setup(scripted(["Hel", "lo"]));

    const response = await postChat(app, { message: "Say hello" });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    expect(response.headers.get("x-accel-buffering")).toBe("no");
    expect(response.headers.get("x-conversation-id")).toMatch(/^[0-9a-f-]{36}$/);

    const raw = parseSse(await response.text());
    const events = raw.map((entry) => chatStreamEventSchema.parse(entry.data));
    const types = events.map((event) => event.type);
    expect(types).toEqual(["conversation", "started", "content", "content", "done"]);
    expect(raw.map((entry) => entry.event)).toEqual(types);
    expect(events.at(0)).toMatchObject({ type: "conversation", created: true });
  });

  it("requires the bearer token", async () => {
    const app = setup(scripted(["x"]));
    const response = await app.request("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: "hi" }),
    });
    expect(response.status).toBe(401);
  });

  it("rejects an empty message, invalid JSON and oversized bodies", async () => {
    const app = setup(scripted(["x"]), { maxBodyBytes: 200 });

    const empty = await postChat(app, { message: "   " });
    expect(empty.status).toBe(400);
    expect(errorEnvelope.parse(await empty.json()).error.code).toBe("validation_failed");

    const broken = await app.request("/api/chat", {
      method: "POST",
      headers: JSON_HEADERS,
      body: "{nope",
    });
    expect(broken.status).toBe(400);
    expect(errorEnvelope.parse(await broken.json()).error.code).toBe("invalid_json");

    const huge = await postChat(app, { message: "x".repeat(1000) });
    expect(huge.status).toBe(413);
    expect(errorEnvelope.parse(await huge.json()).error.code).toBe("payload_too_large");
  });

  it("answers 404 for an unknown conversation", async () => {
    const app = setup(scripted(["x"]));
    const response = await postChat(app, {
      conversationId: "3f2b8c1e-9a4d-4e6b-8f10-2d7c5a9b0e11",
      message: "hi",
    });
    expect(response.status).toBe(404);
    expect(errorEnvelope.parse(await response.json()).error.code).toBe("conversation_not_found");
  });

  it("answers 429 with Retry-After when chats come too fast", async () => {
    const app = setup(scripted(["x"]), {
      chatLimiter: new TokenBucketLimiter({ capacity: 1, refillPerSecond: 1 / 60 }),
    });

    const first = await postChat(app, { message: "one" });
    await first.text();
    const second = await postChat(app, { message: "two" });
    expect(second.status).toBe(429);
    expect(Number(second.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("sends keep-alive comments while the model is slow to answer", async () => {
    const app = setup(scripted(["ok"], 80), { heartbeatMs: 10 });

    const response = await postChat(app, { message: "hi" });
    const text = await response.text();

    expect(text).toContain(": keepalive");
    expect(parseSse(text).at(-1)?.event).toBe("done");
  });

  it("lists, reads, renames and deletes conversations", async () => {
    const app = setup(scripted(["Hello"]));
    const chat = await postChat(app, { message: "Say hello" });
    await chat.text();
    const id = chat.headers.get("x-conversation-id") ?? "";

    const list = await app.request("/api/conversations", { headers: AUTH });
    expect(list.status).toBe(200);
    const listed = z
      .array(z.object({ id: z.string(), title: z.string() }))
      .parse(await list.json());
    expect(listed.map((conversation) => conversation.title)).toEqual(["Say hello"]);

    const detail = await app.request(`/api/conversations/${id}`, { headers: AUTH });
    const loaded = z
      .object({
        conversation: z.object({ id: z.string() }),
        messages: z.array(z.object({ role: z.string(), content: z.string() })),
      })
      .parse(await detail.json());
    expect(loaded.conversation.id).toBe(id);
    expect(loaded.messages.map((message) => [message.role, message.content])).toEqual([
      ["user", "Say hello"],
      ["assistant", "Hello"],
    ]);

    const renamed = await app.request(`/api/conversations/${id}`, {
      method: "PATCH",
      headers: JSON_HEADERS,
      body: JSON.stringify({ title: "Renamed" }),
    });
    expect(renamed.status).toBe(200);
    expect(z.object({ title: z.string() }).parse(await renamed.json()).title).toBe("Renamed");

    const deleted = await app.request(`/api/conversations/${id}`, {
      method: "DELETE",
      headers: AUTH,
    });
    expect(deleted.status).toBe(204);

    const gone = await app.request(`/api/conversations/${id}`, { headers: AUTH });
    expect(gone.status).toBe(404);
  });

  it("validates ids and paging parameters", async () => {
    const app = setup(scripted(["x"]));

    const badId = await app.request("/api/conversations/not-a-uuid", { headers: AUTH });
    expect(badId.status).toBe(400);

    const badPage = await app.request("/api/conversations?limit=0", { headers: AUTH });
    expect(badPage.status).toBe(400);

    const unknown = await app.request("/api/conversations/3f2b8c1e-9a4d-4e6b-8f10-2d7c5a9b0e11", {
      method: "DELETE",
      headers: AUTH,
    });
    expect(unknown.status).toBe(404);
  });

  it("shows queue state and refuses to cancel an unknown job", async () => {
    const app = setup(scripted(["x"]));
    const chat = await postChat(app, { message: "hi" });
    await chat.text();

    const queue = await app.request("/api/queue", { headers: AUTH });
    expect(queue.status).toBe(200);
    expect(await queue.json()).toMatchObject({
      queued: 0,
      running: 0,
      concurrency: 1,
      maxQueued: 4,
      jobs: [],
    });

    const cancel = await app.request("/api/queue/nope/cancel", {
      method: "POST",
      headers: AUTH,
    });
    expect(cancel.status).toBe(404);
    expect(errorEnvelope.parse(await cancel.json()).error.code).toBe("job_not_found");
  });
});
