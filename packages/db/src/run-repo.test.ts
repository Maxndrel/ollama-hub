import { afterEach, describe, expect, it } from "vitest";
import { ValidationError } from "@hub/core";
import { setupDatabase, type SetupDatabaseResult } from "./database.js";

let handle: SetupDatabaseResult | undefined;

afterEach(() => {
  handle?.close();
  handle = undefined;
});

async function setup(): Promise<{
  readonly storage: SetupDatabaseResult["storage"];
  readonly versionId: string;
}> {
  handle = setupDatabase({ dbPath: ":memory:" });
  const agent = await handle.storage.agents.create({
    userId: handle.seed.defaultUser.id,
    name: "A",
    model: "m",
  });
  const versionId = agent.version?.id;
  if (versionId === undefined) {
    throw new Error("Agent has no version");
  }
  return { storage: handle.storage, versionId };
}

describe("SqliteRunRepo", () => {
  it("creates a queued run with defaults", async () => {
    const { storage, versionId } = await setup();
    const run = await storage.runs.create({ agentVersionId: versionId, input: "hi" });
    expect(run).toMatchObject({
      status: "queued",
      priority: 50,
      input: "hi",
      output: null,
      error: null,
      metrics: null,
      startedAt: null,
      finishedAt: null,
    });
    expect(await storage.runs.getById(run.id)).toEqual(run);
  });

  it("moves through a lifecycle and stores metrics", async () => {
    const { storage, versionId } = await setup();
    const run = await storage.runs.create({ agentVersionId: versionId, input: "hi" });
    const started = await storage.runs.update(run.id, { status: "running", startedAt: 5 });
    expect(started).toMatchObject({ status: "running", startedAt: 5 });
    const metrics = { promptTokens: 10, completionTokens: 5, durationMs: 100 };
    const finished = await storage.runs.update(run.id, {
      status: "succeeded",
      output: "done",
      metrics,
      finishedAt: 9,
    });
    expect(finished).toMatchObject({ status: "succeeded", output: "done", metrics, finishedAt: 9 });
  });

  it("returns null for an unknown run and the run itself for an empty update", async () => {
    const { storage, versionId } = await setup();
    expect(
      await storage.runs.update("00000000-0000-4000-8000-000000000000", { status: "failed" }),
    ).toBeNull();
    const run = await storage.runs.create({ agentVersionId: versionId, input: "hi" });
    expect(await storage.runs.update(run.id, {})).toEqual(run);
  });

  it("numbers steps from 0 and keeps their order and payloads", async () => {
    const { storage, versionId } = await setup();
    const run = await storage.runs.create({ agentVersionId: versionId, input: "hi" });
    const first = await storage.runs.addStep({
      runId: run.id,
      type: "model",
      payload: { content: "calling", toolCalls: [{ name: "current_time", arguments: {} }] },
      durationMs: 12,
    });
    const second = await storage.runs.addStep({
      runId: run.id,
      type: "tool_result",
      payload: "ok",
    });
    expect(first?.idx).toBe(0);
    expect(second?.idx).toBe(1);
    expect(second?.durationMs).toBeNull();
    const steps = await storage.runs.listSteps(run.id);
    expect(steps.map((step) => step.type)).toEqual(["model", "tool_result"]);
    expect(steps[0]?.payload).toEqual({
      content: "calling",
      toolCalls: [{ name: "current_time", arguments: {} }],
    });
  });

  it("does not add a step to an unknown run", async () => {
    const { storage } = await setup();
    const step = await storage.runs.addStep({
      runId: "00000000-0000-4000-8000-000000000000",
      type: "model",
      payload: null,
    });
    expect(step).toBeNull();
  });

  it("lists runs and filters by status", async () => {
    const { storage, versionId } = await setup();
    const a = await storage.runs.create({ agentVersionId: versionId, input: "a" });
    await storage.runs.create({ agentVersionId: versionId, input: "b" });
    await storage.runs.update(a.id, { status: "succeeded" });
    expect(await storage.runs.list()).toHaveLength(2);
    const done = await storage.runs.list({ status: "succeeded" });
    expect(done.map((run) => run.id)).toEqual([a.id]);
  });

  it("fails unfinished runs left over from a crash and leaves finished ones alone", async () => {
    const { storage, versionId } = await setup();
    const queued = await storage.runs.create({ agentVersionId: versionId, input: "q" });
    const running = await storage.runs.create({ agentVersionId: versionId, input: "r" });
    const done = await storage.runs.create({ agentVersionId: versionId, input: "d" });
    await storage.runs.update(running.id, { status: "running" });
    await storage.runs.update(done.id, { status: "succeeded" });

    expect(await storage.runs.failInterrupted("Interrupted by a restart")).toBe(2);
    expect(await storage.runs.getById(queued.id)).toMatchObject({
      status: "failed",
      error: "Interrupted by a restart",
    });
    expect((await storage.runs.getById(running.id))?.status).toBe("failed");
    expect((await storage.runs.getById(done.id))?.status).toBe("succeeded");
    expect((await storage.runs.getById(queued.id))?.finishedAt).not.toBeNull();
  });

  it("deletes a run together with its steps", async () => {
    const { storage, versionId } = await setup();
    const run = await storage.runs.create({ agentVersionId: versionId, input: "hi" });
    await storage.runs.addStep({ runId: run.id, type: "model", payload: "x" });
    expect(await storage.runs.delete(run.id)).toBe(true);
    expect(await storage.runs.getById(run.id)).toBeNull();
    expect(await storage.runs.listSteps(run.id)).toEqual([]);
    expect(await storage.runs.delete(run.id)).toBe(false);
  });

  it("rejects invalid input", async () => {
    const { storage, versionId } = await setup();
    await expect(storage.runs.create({ agentVersionId: versionId, input: "" })).rejects.toThrow(
      ValidationError,
    );
    await expect(storage.runs.create({ agentVersionId: "nope", input: "x" })).rejects.toThrow(
      ValidationError,
    );
  });
});
