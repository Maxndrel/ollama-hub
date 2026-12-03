import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ValidationError } from "@hub/core";
import { setupDatabase, type SetupDatabaseResult } from "./database.js";

describe("SqliteModelSettingsRepo", () => {
  let handle: SetupDatabaseResult;

  beforeEach(() => {
    handle = setupDatabase({ dbPath: ":memory:" });
  });
  afterEach(() => {
    handle.close();
  });

  it("returns null for a model with no settings", async () => {
    expect(await handle.storage.modelSettings.get("qwen3:1.7b")).toBeNull();
  });

  it("creates a row, leaving unset fields at null", async () => {
    const saved = await handle.storage.modelSettings.upsert("qwen3:1.7b", { numCtx: 8192 });
    expect(saved).toMatchObject({ model: "qwen3:1.7b", numCtx: 8192, thinkDefault: null });
    expect(await handle.storage.modelSettings.get("qwen3:1.7b")).toEqual(saved);
  });

  it("keeps fields that are left out, and changes the ones given", async () => {
    const repo = handle.storage.modelSettings;
    await repo.upsert("m", { numCtx: 8192, thinkDefault: true });
    const next = await repo.upsert("m", { thinkDefault: false });
    expect(next.numCtx).toBe(8192);
    expect(next.thinkDefault).toBe(false);
  });

  it("clears a field back to the default with null", async () => {
    const repo = handle.storage.modelSettings;
    await repo.upsert("m", { numCtx: 8192, thinkDefault: true });
    const next = await repo.upsert("m", { numCtx: null });
    expect(next.numCtx).toBeNull();
    expect(next.thinkDefault).toBe(true);
  });

  it("rejects out-of-range context sizes", async () => {
    await expect(handle.storage.modelSettings.upsert("m", { numCtx: 100 })).rejects.toThrow(
      ValidationError,
    );
    await expect(handle.storage.modelSettings.upsert("m", { numCtx: 4096.5 })).rejects.toThrow(
      ValidationError,
    );
  });

  it("rejects an empty model name", async () => {
    await expect(handle.storage.modelSettings.upsert("  ", {})).rejects.toThrow(ValidationError);
  });

  it("lists rows ordered by model name", async () => {
    const repo = handle.storage.modelSettings;
    await repo.upsert("b-model", { numCtx: 4096 });
    await repo.upsert("a-model", { numCtx: 8192 });
    expect((await repo.list()).map((r) => r.model)).toEqual(["a-model", "b-model"]);
  });

  it("deletes a row and reports whether one existed", async () => {
    const repo = handle.storage.modelSettings;
    await repo.upsert("m", { numCtx: 4096 });
    expect(await repo.delete("m")).toBe(true);
    expect(await repo.delete("m")).toBe(false);
    expect(await repo.get("m")).toBeNull();
  });
});
