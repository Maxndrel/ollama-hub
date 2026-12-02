import { afterEach, describe, expect, it } from "vitest";
import { ValidationError } from "@hub/core";
import { setupDatabase, type SetupDatabaseResult } from "./database.js";
import { slugify } from "./repos/agent-repo.js";

let handle: SetupDatabaseResult | undefined;

function setup(): SetupDatabaseResult {
  handle = setupDatabase({ dbPath: ":memory:" });
  return handle;
}

afterEach(() => {
  handle?.close();
  handle = undefined;
});

describe("SqliteAgentRepo", () => {
  it("creates an agent with version 1 and a slug", async () => {
    const { storage, seed } = setup();
    const created = await storage.agents.create({
      userId: seed.defaultUser.id,
      name: "Research Helper",
      model: "qwen3:1.7b",
    });
    expect(created.agent.slug).toBe("research-helper");
    expect(created.version?.version).toBe(1);
    expect(created.agent.currentVersionId).toBe(created.version?.id);
    expect(created.version?.maxSteps).toBe(5);
    expect(created.version?.tools).toEqual([]);
  });

  it("adds a numeric suffix when the slug is taken", async () => {
    const { storage, seed } = setup();
    const base = { userId: seed.defaultUser.id, model: "m" };
    const first = await storage.agents.create({ ...base, name: "Helper" });
    const second = await storage.agents.create({ ...base, name: "helper" });
    expect(first.agent.slug).toBe("helper");
    expect(second.agent.slug).toBe("helper-2");
  });

  it("creates a new version when a version field changes and keeps the old one", async () => {
    const { storage, seed } = setup();
    const created = await storage.agents.create({
      userId: seed.defaultUser.id,
      name: "A",
      model: "m1",
    });
    const updated = await storage.agents.update(created.agent.id, { model: "m2" });
    expect(updated?.version?.version).toBe(2);
    expect(updated?.version?.model).toBe("m2");
    const versions = await storage.agents.listVersions(created.agent.id);
    expect(versions.map((v) => v.version)).toEqual([2, 1]);
    expect(versions[1]?.model).toBe("m1");
  });

  it("renames without creating a version", async () => {
    const { storage, seed } = setup();
    const created = await storage.agents.create({
      userId: seed.defaultUser.id,
      name: "Old",
      model: "m",
    });
    const updated = await storage.agents.update(created.agent.id, { name: "New" });
    expect(updated?.agent.name).toBe("New");
    expect(updated?.version?.version).toBe(1);
  });

  it("does not create a version when nothing actually changed", async () => {
    const { storage, seed } = setup();
    const created = await storage.agents.create({
      userId: seed.defaultUser.id,
      name: "Same",
      model: "m",
      systemPrompt: "hi",
    });
    const updated = await storage.agents.update(created.agent.id, {
      model: "m",
      systemPrompt: "hi",
    });
    expect(updated?.version?.version).toBe(1);
    expect(await storage.agents.listVersions(created.agent.id)).toHaveLength(1);
  });

  it("drops numCtx from params", async () => {
    const { storage, seed } = setup();
    const created = await storage.agents.create({
      userId: seed.defaultUser.id,
      name: "Ctx",
      model: "m",
      params: { temperature: 0.2, numCtx: 8192 },
    });
    expect(created.version?.params).toEqual({ temperature: 0.2 });
  });

  it("rejects out-of-range input", async () => {
    const { storage, seed } = setup();
    const base = { userId: seed.defaultUser.id, name: "X", model: "m" };
    await expect(storage.agents.create({ ...base, maxSteps: 0 })).rejects.toThrow(ValidationError);
    await expect(
      storage.agents.create({ ...base, tools: ["a", "b", "c", "d", "e", "f"] }),
    ).rejects.toThrow(ValidationError);
  });

  it("returns null when updating an unknown agent", async () => {
    const { storage } = setup();
    expect(
      await storage.agents.update("00000000-0000-4000-8000-000000000000", { name: "Z" }),
    ).toBeNull();
  });

  it("deletes an agent together with its versions", async () => {
    const { storage, seed } = setup();
    const created = await storage.agents.create({
      userId: seed.defaultUser.id,
      name: "Gone",
      model: "m",
    });
    expect(await storage.agents.delete(created.agent.id)).toBe(true);
    expect(await storage.agents.getById(created.agent.id)).toBeNull();
    expect(await storage.agents.listVersions(created.agent.id)).toEqual([]);
    expect(await storage.agents.delete(created.agent.id)).toBe(false);
  });
});

describe("slugify", () => {
  it("normalises names", () => {
    expect(slugify("  Hello, World!  ")).toBe("hello-world");
    expect(slugify("Café Bot")).toBe("cafe-bot");
    expect(slugify("!!!")).toBe("agent");
    expect(slugify("a".repeat(100))).toHaveLength(60);
  });
});
