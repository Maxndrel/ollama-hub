import { afterEach, describe, expect, it } from "vitest";
import { ValidationError } from "@hub/core";
import {
  DB_VERSION,
  migrateDatabase,
  openDatabase,
  pingDatabase,
  seedDatabase,
  setupDatabase,
  type DatabaseHandle,
  type SetupDatabaseResult,
} from "./index.js";

describe("@hub/db", () => {
  const openHandles: Array<{ close: () => void }> = [];

  afterEach(() => {
    while (openHandles.length > 0) {
      openHandles.pop()?.close();
    }
  });

  function setupInMemory(ollamaUrl = "http://127.0.0.1:11434"): SetupDatabaseResult {
    const result = setupDatabase({ dbPath: ":memory:", ollamaUrl });
    openHandles.push(result);
    return result;
  }

  it("exports the package version and enables required SQLite pragmas", () => {
    expect(DB_VERSION).toBe("0.1.0");
    const handle: DatabaseHandle = openDatabase(":memory:");
    openHandles.push(handle);

    const fkResult = handle.sqlite.pragma("foreign_keys", { simple: true });
    const busyTimeout = handle.sqlite.pragma("busy_timeout", { simple: true });
    expect(fkResult).toBe(1);
    expect(busyTimeout).toBe(5000);
    expect(pingDatabase(handle.sqlite)).toBe(true);
  });

  it("applies migrations and seeds default user and local node idempotently", () => {
    const handle = openDatabase(":memory:");
    openHandles.push(handle);
    migrateDatabase(handle.db);

    const tables = handle.sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all() as Array<{ name: string }>;
    const tableNames = tables.map((t) => t.name);
    expect(tableNames).toEqual(
      expect.arrayContaining([
        "users",
        "nodes",
        "conversations",
        "messages",
        "agents",
        "agent_versions",
        "runs",
        "run_steps",
      ]),
    );

    const firstSeed = seedDatabase(handle.db, { ollamaUrl: "http://localhost:11434" });
    const secondSeed = seedDatabase(handle.db, { ollamaUrl: "http://localhost:11434" });

    expect(firstSeed.defaultUser.id).toBe(secondSeed.defaultUser.id);
    expect(firstSeed.localNode.id).toBe(secondSeed.localNode.id);
    expect(firstSeed.localNode).toMatchObject({
      name: "local",
      baseUrl: "http://localhost:11434",
      backendType: "ollama",
      capacity: { vramMb: 4096, maxContext: 4096, maxParallel: 1 },
      enabled: true,
    });

    const userCount = handle.sqlite.prepare("SELECT COUNT(*) as count FROM users").get() as {
      count: number;
    };
    const nodeCount = handle.sqlite.prepare("SELECT COUNT(*) as count FROM nodes").get() as {
      count: number;
    };
    expect(userCount.count).toBe(1);
    expect(nodeCount.count).toBe(1);
  });

  it("supports NodeRepo create, get, list, update, delete and rejects non-localhost URLs", async () => {
    const { storage } = setupInMemory();

    await expect(
      storage.nodes.create({
        name: "remote",
        baseUrl: "http://192.168.1.50:11434",
        capacity: { vramMb: 2048, maxContext: 4096, maxParallel: 1 },
      }),
    ).rejects.toThrow(ValidationError);

    const created = await storage.nodes.create({
      name: "secondary",
      baseUrl: "http://localhost:11435",
      capacity: { vramMb: 2048, maxContext: 4096, maxParallel: 1 },
      enabled: false,
    });

    expect(await storage.nodes.getById(created.id)).toEqual(created);
    expect(await storage.nodes.list()).toHaveLength(2);
    expect(await storage.nodes.list({ enabledOnly: true })).toHaveLength(1);

    const updated = await storage.nodes.update(created.id, {
      name: "secondary-updated",
      enabled: true,
    });
    expect(updated?.name).toBe("secondary-updated");
    expect(updated?.enabled).toBe(true);
    expect(await storage.nodes.list({ enabledOnly: true })).toHaveLength(2);

    expect(await storage.nodes.delete(created.id)).toBe(true);
    expect(await storage.nodes.delete(created.id)).toBe(false);
    expect(await storage.nodes.getById(created.id)).toBeNull();
  });

  it("supports ConversationRepo and MessageRepo CRUD and cascades message deletes", async () => {
    const { storage, seed } = setupInMemory();

    const conversation = await storage.conversations.create({
      userId: seed.defaultUser.id,
      title: "First chat",
      model: "qwen3:1.7b",
    });
    expect(await storage.conversations.getById(conversation.id)).toEqual(conversation);
    expect(await storage.conversations.list({ userId: seed.defaultUser.id })).toHaveLength(1);

    const updatedConv = await storage.conversations.update(conversation.id, {
      title: "Renamed chat",
      model: "llama3.2:1b",
    });
    expect(updatedConv?.title).toBe("Renamed chat");
    expect(updatedConv?.model).toBe("llama3.2:1b");

    const userMsg = await storage.messages.create({
      conversationId: conversation.id,
      role: "user",
      content: "Hello!",
    });
    const assistantMsg = await storage.messages.create({
      conversationId: conversation.id,
      role: "assistant",
      content: "",
      thinking: "Need to check time",
      toolCalls: [{ id: "call_1", name: "clock", arguments: { tz: "UTC" } }],
      metrics: { promptTokens: 12, completionTokens: 6, durationMs: 140 },
    });

    expect(await storage.messages.getById(assistantMsg.id)).toEqual(assistantMsg);
    expect(await storage.messages.list({ conversationId: conversation.id })).toHaveLength(2);

    const updatedMsg = await storage.messages.update(assistantMsg.id, {
      content: "The time is 12:00 UTC.",
    });
    expect(updatedMsg?.content).toBe("The time is 12:00 UTC.");

    expect(await storage.messages.delete(userMsg.id)).toBe(true);
    expect(await storage.messages.list({ conversationId: conversation.id })).toHaveLength(1);

    // Deleting the conversation must cascade-delete its remaining messages
    expect(await storage.conversations.delete(conversation.id)).toBe(true);
    expect(await storage.conversations.getById(conversation.id)).toBeNull();
    expect(await storage.messages.getById(assistantMsg.id)).toBeNull();
    expect(await storage.messages.list({ conversationId: conversation.id })).toHaveLength(0);
  });
});
