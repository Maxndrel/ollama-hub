import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DefaultChatService,
  InMemoryJobQueue,
  type ChatEvent,
  type ChatRequest,
  type ModelBackend,
} from "@hub/core";
import { setupDatabase } from "@hub/db";

const DONE: ChatEvent = {
  type: "done",
  doneReason: "stop",
  metrics: {
    promptTokens: 5,
    completionTokens: 2,
    totalDurationMs: 100,
    loadDurationMs: 10,
    tokensPerSecond: 20,
  },
};

async function* reply(gate?: Promise<void>): AsyncGenerator<ChatEvent> {
  if (gate !== undefined) {
    await gate;
  }
  yield { type: "content", delta: "ok" };
  yield DONE;
}

async function drain(events: AsyncIterable<unknown>): Promise<unknown[]> {
  const collected: unknown[] = [];
  for await (const event of events) {
    collected.push(event);
  }
  return collected;
}

describe("switching models in an existing conversation", () => {
  const cleanups: (() => Promise<void>)[] = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
  });

  /** holdCall: the number of the chat call (1-based) that waits until release() is called. */
  function setup(options: { maxQueued?: number; holdCall?: number } = {}) {
    const db = setupDatabase({ dbPath: ":memory:", ollamaUrl: "http://127.0.0.1:11434" });
    const queue = new InMemoryJobQueue({
      concurrency: 1,
      maxQueued: options.maxQueued ?? 4,
      defaultTimeoutMs: null,
    });
    cleanups.push(async () => {
      await queue.close();
      db.close();
    });

    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const seen: string[] = [];
    const backend: ModelBackend = {
      health: () => Promise.resolve({ ok: true }),
      listModels: () => Promise.resolve([]),
      listRunning: () => Promise.resolve([]),
      showModel: () => Promise.reject(new Error("showModel is not used in this test")),
      chat: (request: ChatRequest) => {
        seen.push(request.model);
        return reply(options.holdCall === seen.length ? held : undefined);
      },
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
      defaultModel: "default-model",
      numCtx: 8192,
      replyReserve: 1024,
    });
    const modelOf = async (id: string): Promise<string | undefined> =>
      (await db.storage.conversations.getById(id))?.model;
    return { chat, seen, modelOf, release: () => { release(); } };
  }

  it("starts a new conversation on the requested model", async () => {
    const { chat, modelOf } = setup();
    const run = await chat.start({ message: "hi", model: "model-a" });
    await drain(run.events);
    expect(await modelOf(run.conversationId)).toBe("model-a");
  });

  it("switches an existing conversation when a model is given, and keeps it afterwards", async () => {
    const { chat, seen, modelOf } = setup();
    const first = await chat.start({ message: "hi", model: "model-a" });
    await drain(first.events);

    const second = await chat.start({
      conversationId: first.conversationId,
      message: "again",
      model: "model-b",
    });
    await drain(second.events);
    expect(await modelOf(first.conversationId)).toBe("model-b");

    const third = await chat.start({ conversationId: first.conversationId, message: "and again" });
    await drain(third.events);
    expect(seen).toEqual(["model-a", "model-b", "model-b"]);
  });

  it("leaves the model unchanged when the message cannot be queued", async () => {
    const { chat, seen, modelOf, release } = setup({ maxQueued: 0, holdCall: 2 });
    const target = await chat.start({ message: "hi", model: "model-a" });
    await drain(target.events);

    const blocker = await chat.start({ message: "busy", model: "model-a" });
    await vi.waitFor(() => {
      expect(seen).toHaveLength(2);
    });

    await expect(
      chat.start({ conversationId: target.conversationId, message: "switch", model: "model-b" }),
    ).rejects.toThrow();
    expect(await modelOf(target.conversationId)).toBe("model-a");

    release();
    await drain(blocker.events);
  });
});
