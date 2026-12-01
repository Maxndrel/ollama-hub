import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BackendUnavailableError,
  ContextTooLargeError,
  ConversationNotFoundError,
  DefaultChatService,
  InMemoryJobQueue,
  ModelNotFoundError,
  QueueFullError,
  RequestAbortedError,
  type ChatEvent,
  type ChatRequest,
  type ChatRun,
  type ChatServiceOptions,
  type ModelBackend,
} from "@hub/core";
import { setupDatabase, type SetupDatabaseResult } from "@hub/db";
import type { ChatStreamEvent } from "@hub/shared";

type ChatScript = (
  request: ChatRequest,
  signal: AbortSignal | undefined,
) => AsyncIterable<ChatEvent>;

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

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

function eventsOf(events: readonly ChatEvent[]): AsyncIterable<ChatEvent> {
  return (async function* (): AsyncGenerator<ChatEvent> {
    for (const event of events) {
      await Promise.resolve();
      yield event;
    }
  })();
}

function reply(...parts: string[]): ChatScript {
  const events: ChatEvent[] = [
    ...parts.map((delta): ChatEvent => ({ type: "content", delta })),
    DONE,
  ];
  return () => eventsOf(events);
}

function failing(error: Error): ChatScript {
  return () => ({
    [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(error) }),
  });
}

function partialThenFail(): ChatScript {
  return async function* (): AsyncGenerator<ChatEvent> {
    await Promise.resolve();
    yield { type: "content", delta: "Par" };
    throw new BackendUnavailableError("connection lost");
  };
}

/** Sends one chunk, then waits until aborted, like a real backend would. */
function hanging(signals: AbortSignal[]): ChatScript {
  return async function* (_request, signal): AsyncGenerator<ChatEvent> {
    if (signal !== undefined) {
      signals.push(signal);
    }
    yield { type: "content", delta: "Par" };
    await new Promise<never>((_resolve, reject) => {
      signal?.addEventListener(
        "abort",
        () => {
          reject(new RequestAbortedError("Request aborted"));
        },
        { once: true },
      );
    });
  };
}

function gated(gate: Promise<undefined>): ChatScript {
  return async function* (): AsyncGenerator<ChatEvent> {
    await gate;
    yield { type: "content", delta: "ok" };
    yield DONE;
  };
}

interface HarnessOptions {
  readonly numCtx?: number;
  readonly replyReserve?: number;
  readonly maxQueued?: number;
  readonly running?: readonly string[];
  readonly onError?: ChatServiceOptions["onError"];
}

interface Harness {
  readonly service: DefaultChatService;
  readonly storage: SetupDatabaseResult["storage"];
  readonly requests: ChatRequest[];
}

async function collect(run: ChatRun): Promise<ChatStreamEvent[]> {
  const events: ChatStreamEvent[] = [];
  for await (const event of run.events) {
    events.push(event);
  }
  return events;
}

const pause = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

describe("DefaultChatService", () => {
  const cleanups: (() => Promise<void>)[] = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
  });

  function setup(script: ChatScript, options: HarnessOptions = {}): Harness {
    const db = setupDatabase({ dbPath: ":memory:", ollamaUrl: "http://127.0.0.1:11434" });
    const queue = new InMemoryJobQueue({
      concurrency: 1,
      maxQueued: options.maxQueued ?? 8,
      defaultTimeoutMs: null,
    });
    cleanups.push(async () => {
      await queue.close();
      db.close();
    });

    const requests: ChatRequest[] = [];
    const running = options.running ?? [];
    const backend: ModelBackend = {
      health: () => Promise.resolve({ ok: true }),
      listModels: () => Promise.resolve([]),
      listRunning: () =>
        Promise.resolve(running.map((name) => ({ name, sizeBytes: 1, sizeVramBytes: 1 }))),
      showModel: () => Promise.reject(new Error("showModel is not used in this test")),
      chat: (request, signal) => {
        requests.push(request);
        return script(request, signal);
      },
      pullModel: () => {
        throw new Error("pullModel is not used in this test");
      },
      deleteModel: () => Promise.resolve(),
    };

    const service = new DefaultChatService({
      backend,
      queue,
      storage: db.storage,
      userId: db.seed.defaultUser.id,
      defaultModel: "qwen3:1.7b",
      numCtx: options.numCtx ?? 4096,
      replyReserve: options.replyReserve ?? 1024,
      onError: options.onError,
    });
    return { service, storage: db.storage, requests };
  }

  it("streams a reply and saves both messages", async () => {
    const { service, storage } = setup(reply("Hel", "lo"));

    const run = await service.start({ message: "Say hello" });
    const events = await collect(run);

    expect(events.map((event) => event.type)).toEqual([
      "conversation",
      "started",
      "content",
      "content",
      "done",
    ]);
    expect(events.at(0)).toMatchObject({ type: "conversation", created: true, title: "Say hello" });
    expect(events.at(1)).toMatchObject({ type: "started", expectModelLoad: true });
    expect(events.at(-1)).toMatchObject({
      type: "done",
      doneReason: "stop",
      metrics: { completionTokens: 2, durationMs: 1000, loadDurationMs: 200, tokensPerSecond: 20 },
    });

    const messages = await storage.messages.list({ conversationId: run.conversationId });
    expect(messages.map((message) => [message.role, message.content])).toEqual([
      ["user", "Say hello"],
      ["assistant", "Hello"],
    ]);
    expect(messages.at(1)?.metrics).toEqual({
      promptTokens: 5,
      completionTokens: 2,
      durationMs: 1000,
    });
  });

  it("does not expect a model load when the model is already running", async () => {
    const { service } = setup(reply("ok"), { running: ["qwen3:1.7b"] });
    const events = await collect(await service.start({ message: "hi" }));
    expect(events.at(1)).toMatchObject({ type: "started", expectModelLoad: false });
  });

  it("turns thinking off by default and passes an explicit choice through", async () => {
    const { service, requests } = setup(reply("ok"));
    await collect(await service.start({ message: "one" }));
    await collect(await service.start({ message: "two", think: true }));

    expect(requests.at(0)?.think).toBe(false);
    expect(requests.at(1)?.think).toBe(true);
    expect(requests.at(0)?.model).toBe("qwen3:1.7b");
    expect(requests.at(0)?.options?.numCtx).toBe(4096);
  });

  it("continues a conversation and sends earlier turns as context", async () => {
    const { service, requests } = setup(reply("Hello"));
    const first = await service.start({ message: "Say hello" });
    await collect(first);

    const second = await service.start({ conversationId: first.conversationId, message: "Again" });
    const events = await collect(second);

    expect(events.at(0)).toMatchObject({ type: "conversation", created: false });
    expect(requests.at(1)?.messages.map((message) => [message.role, message.content])).toEqual([
      ["user", "Say hello"],
      ["assistant", "Hello"],
      ["user", "Again"],
    ]);
  });

  it("stores a system prompt from a new conversation and reuses it on later turns", async () => {
    const { service, storage, requests } = setup(reply("ok"));
    const first = await service.start({ message: "hi", systemPrompt: "Be brief." });
    await collect(first);
    await collect(await service.start({ conversationId: first.conversationId, message: "more" }));

    const stored = await storage.messages.list({ conversationId: first.conversationId });
    expect(stored.at(0)).toMatchObject({ role: "system", content: "Be brief." });
    expect(requests.at(0)?.messages.at(0)).toMatchObject({ role: "system", content: "Be brief." });
    expect(requests.at(1)?.messages.at(0)).toMatchObject({ role: "system", content: "Be brief." });
    expect(requests.at(1)?.messages.filter((message) => message.role === "system")).toHaveLength(1);
  });

  it("drops the oldest turns when the context window is full", async () => {
    const { service, storage, requests } = setup(reply("y".repeat(90)), {
      numCtx: 256,
      replyReserve: 64,
    });

    let conversationId: string | undefined;
    for (let turn = 0; turn < 4; turn += 1) {
      const run = await service.start({
        ...(conversationId === undefined ? {} : { conversationId }),
        message: "x".repeat(90),
      });
      conversationId = run.conversationId;
      await collect(run);
    }

    expect(conversationId).toBeDefined();
    const sent = requests.at(-1)?.messages ?? [];
    expect(sent).toHaveLength(5);
    expect(sent.at(0)?.role).toBe("user");
    const stored = await storage.messages.list({ conversationId: conversationId ?? "" });
    expect(stored).toHaveLength(8);
  });

  it("rejects an unknown conversation", async () => {
    const { service } = setup(reply("ok"));
    await expect(
      service.start({ conversationId: randomUUID(), message: "hi" }),
    ).rejects.toBeInstanceOf(ConversationNotFoundError);
  });

  it("rejects a message that cannot fit and saves nothing", async () => {
    const { service, storage } = setup(reply("ok"), { numCtx: 256, replyReserve: 64 });

    await expect(service.start({ message: "z".repeat(1000) })).rejects.toBeInstanceOf(
      ContextTooLargeError,
    );
    expect(await storage.conversations.list()).toHaveLength(0);
  });

  it("reports a missing model as an error event and keeps the user message", async () => {
    const { service, storage } = setup(
      failing(new ModelNotFoundError("model 'nope' not found", "nope")),
    );

    const run = await service.start({ message: "hi", model: "nope" });
    const events = await collect(run);

    expect(events.at(-1)).toMatchObject({
      type: "error",
      code: "model_not_found",
      retryable: false,
    });
    const stored = await storage.messages.list({ conversationId: run.conversationId });
    expect(stored.map((message) => message.role)).toEqual(["user"]);
  });

  it("saves the partial reply when the stream fails midway", async () => {
    const { service, storage } = setup(partialThenFail());

    const run = await service.start({ message: "hi" });
    const events = await collect(run);

    expect(events.map((event) => event.type)).toEqual([
      "conversation",
      "started",
      "content",
      "error",
    ]);
    expect(events.at(-1)).toMatchObject({ code: "backend_unavailable", retryable: true });
    const stored = await storage.messages.list({ conversationId: run.conversationId });
    expect(stored.at(1)).toMatchObject({ role: "assistant", content: "Par", metrics: null });
  });

  it("does not leak details of unexpected errors, and reports them to onError", async () => {
    const reported: unknown[] = [];
    const { service } = setup(failing(new Error("database password is hunter2")), {
      onError: (error) => {
        reported.push(error);
      },
    });

    const events = await collect(await service.start({ message: "hi" }));

    const last = events.at(-1);
    expect(last).toMatchObject({ type: "error", code: "internal_error" });
    expect(JSON.stringify(last)).not.toContain("hunter2");
    expect(reported).toHaveLength(1);
  });

  it("cancels generation and keeps the partial reply on cancel()", async () => {
    const signals: AbortSignal[] = [];
    const { service, storage } = setup(hanging(signals));

    const run = await service.start({ message: "hi" });
    const seen: ChatStreamEvent[] = [];
    for await (const event of run.events) {
      seen.push(event);
      if (event.type === "content") {
        run.cancel("stop");
      }
    }

    expect(seen.at(-1)).toMatchObject({ type: "error", code: "cancelled" });
    expect(signals.at(0)?.aborted).toBe(true);
    const stored = await storage.messages.list({ conversationId: run.conversationId });
    expect(stored.at(1)).toMatchObject({ role: "assistant", content: "Par", metrics: null });
  });

  it("stops generation when the consumer stops listening", async () => {
    const signals: AbortSignal[] = [];
    const { service, storage } = setup(hanging(signals));

    const run = await service.start({ message: "hi" });
    for await (const event of run.events) {
      if (event.type === "content") {
        break;
      }
    }

    await vi.waitFor(async () => {
      const stored = await storage.messages.list({ conversationId: run.conversationId });
      expect(stored.map((message) => message.role)).toEqual(["user", "assistant"]);
    });
    expect(signals.at(0)?.aborted).toBe(true);
  });

  it("reports queue positions while waiting for the lane", async () => {
    const gate = deferred<undefined>();
    const { service } = setup(gated(gate.promise));

    const first = await service.start({ message: "one" });
    const second = await service.start({ message: "two" });
    gate.resolve(undefined);
    const [, secondEvents] = await Promise.all([collect(first), collect(second)]);

    expect(secondEvents.map((event) => event.type)).toEqual([
      "conversation",
      "queued",
      "started",
      "content",
      "done",
    ]);
    expect(secondEvents.at(1)).toMatchObject({ type: "queued", position: 1 });
  });

  it("rejects work when the queue is full and leaves no trace of it", async () => {
    const gate = deferred<undefined>();
    const { service, storage } = setup(gated(gate.promise), { maxQueued: 0 });

    const first = await service.start({ message: "one" });
    await expect(service.start({ message: "two" })).rejects.toBeInstanceOf(QueueFullError);
    expect(await storage.conversations.list()).toHaveLength(1);

    gate.resolve(undefined);
    await collect(first);
  });

  it("lists conversations newest activity first", async () => {
    const { service } = setup(reply("ok"));

    const a = await service.start({ message: "first chat" });
    await collect(a);
    await pause(5);
    const b = await service.start({ message: "second chat" });
    await collect(b);

    let titles = (await service.listConversations()).map((conversation) => conversation.title);
    expect(titles).toEqual(["second chat", "first chat"]);

    await pause(5);
    await collect(await service.start({ conversationId: a.conversationId, message: "more" }));
    titles = (await service.listConversations()).map((conversation) => conversation.title);
    expect(titles).toEqual(["first chat", "second chat"]);
  });

  it("renames and deletes conversations", async () => {
    const { service, storage } = setup(reply("ok"));
    const run = await service.start({ message: "hi" });
    await collect(run);

    const renamed = await service.renameConversation(run.conversationId, "Renamed");
    expect(renamed.title).toBe("Renamed");
    const loaded = await service.getConversation(run.conversationId);
    expect(loaded.messages).toHaveLength(2);

    await service.deleteConversation(run.conversationId);
    await expect(service.getConversation(run.conversationId)).rejects.toBeInstanceOf(
      ConversationNotFoundError,
    );
    expect(await storage.messages.list({ conversationId: run.conversationId })).toHaveLength(0);
  });

  it("cancels a reply in progress when its conversation is deleted", async () => {
    const signals: AbortSignal[] = [];
    const { service, storage } = setup(hanging(signals));

    const run = await service.start({ message: "hi" });
    const seen: ChatStreamEvent[] = [];
    for await (const event of run.events) {
      seen.push(event);
      if (event.type === "content") {
        await service.deleteConversation(run.conversationId);
      }
    }

    expect(seen.at(-1)).toMatchObject({ type: "error", code: "cancelled" });
    expect(signals.at(0)?.aborted).toBe(true);
    expect(await storage.conversations.getById(run.conversationId)).toBeNull();
  });
});
