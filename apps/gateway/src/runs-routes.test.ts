import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  AgentNotFoundError,
  AsyncChannel,
  type AgentRunHandle,
  type AgentRunner,
  type RunEvent,
  type RunRepo,
} from "@hub/core";
import type { Run, RunStep } from "@hub/shared";
import { createApp } from "./app.js";

const RUN_ID = "run-1";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: RUN_ID,
    agentVersionId: "ver-1",
    conversationId: null,
    nodeId: null,
    status: "succeeded",
    priority: 50,
    input: "hello",
    output: "hi",
    error: null,
    metrics: null,
    createdAt: 1_000,
    startedAt: 1_100,
    finishedAt: 1_200,
    ...overrides,
  };
}

function makeStep(): RunStep {
  return {
    id: "step-1",
    runId: RUN_ID,
    idx: 0,
    type: "model",
    payload: { step: 1 },
    durationMs: 12,
    createdAt: 1_100,
  };
}

function fakeHandle(cancel: AgentRunner["cancel"]): AgentRunHandle {
  const channel = new AsyncChannel<RunEvent>(() => undefined);
  channel.push({ type: "run", runId: RUN_ID });
  channel.push({
    type: "done",
    runId: RUN_ID,
    output: "hi",
    metrics: { promptTokens: 1, completionTokens: 1, durationMs: 1 },
  });
  channel.close();
  return {
    runId: RUN_ID,
    events: channel,
    cancel: (reason) => {
      cancel(RUN_ID, reason);
    },
  };
}

function setup() {
  const start = vi.fn<AgentRunner["start"]>();
  const cancel = vi.fn<AgentRunner["cancel"]>();
  const getById = vi.fn<RunRepo["getById"]>();
  const list = vi.fn<RunRepo["list"]>();
  const listSteps = vi.fn<RunRepo["listSteps"]>();
  list.mockResolvedValue([]);
  listSteps.mockResolvedValue([]);
  const app = createApp({
    runner: { start, cancel },
    runs: { getById, list, listSteps },
  });
  return { app, start, cancel, getById, list, listSteps };
}

const errorSchema = z.object({ error: z.object({ code: z.string() }) });
async function errorCode(res: Response): Promise<string> {
  const body: unknown = await res.json();
  return errorSchema.parse(body).error.code;
}

const runBodySchema = z.object({ id: z.string(), steps: z.array(z.object({ idx: z.number() })) });

describe("run routes", () => {
  it("streams a run as server-sent events and does not cancel it", async () => {
    const { app, start, cancel } = setup();
    start.mockResolvedValue(fakeHandle(cancel));
    const res = await app.request("/api/agents/agent-1/runs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ input: "hello" }),
    });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("event: run");
    expect(text).toContain("event: done");
    expect(start).toHaveBeenCalledWith({ agentId: "agent-1", input: "hello", priority: undefined });
    expect(cancel).not.toHaveBeenCalled();
  });

  it("answers 404 for an unknown agent", async () => {
    const { app, start } = setup();
    start.mockRejectedValue(new AgentNotFoundError("nope"));
    const res = await app.request("/api/agents/nope/runs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ input: "hello" }),
    });
    expect(res.status).toBe(404);
    expect(await errorCode(res)).toBe("agent_not_found");
  });

  it("returns a run with its steps", async () => {
    const { app, getById, listSteps } = setup();
    getById.mockResolvedValue(makeRun());
    listSteps.mockResolvedValue([makeStep()]);
    const res = await app.request(`/api/runs/${RUN_ID}`);
    expect(res.status).toBe(200);
    const body = runBodySchema.parse(await res.json());
    expect(body.id).toBe(RUN_ID);
    expect(body.steps).toHaveLength(1);
  });

  it("answers 404 for an unknown run", async () => {
    const { app, getById } = setup();
    getById.mockResolvedValue(null);
    const res = await app.request("/api/runs/missing");
    expect(res.status).toBe(404);
    expect(await errorCode(res)).toBe("run_not_found");
  });

  it("cancels an active run", async () => {
    const { app, getById, cancel } = setup();
    getById.mockResolvedValue(makeRun({ status: "running" }));
    cancel.mockReturnValue(true);
    const res = await app.request(`/api/runs/${RUN_ID}/cancel`, { method: "POST" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ cancelled: true });
    expect(cancel).toHaveBeenCalledWith(RUN_ID, "Cancelled by the user");
  });

  it("answers 404 when cancelling an unknown run", async () => {
    const { app, getById, cancel } = setup();
    getById.mockResolvedValue(null);
    const res = await app.request("/api/runs/missing/cancel", { method: "POST" });
    expect(res.status).toBe(404);
    expect(cancel).not.toHaveBeenCalled();
  });

  it("lists runs with filters and paging", async () => {
    const { app, list } = setup();
    list.mockResolvedValue([makeRun()]);
    const res = await app.request("/api/runs?status=failed&limit=5");
    expect(res.status).toBe(200);
    expect(list).toHaveBeenCalledWith({ status: "failed", limit: 5, offset: 0 });
    expect(await res.json()).toHaveLength(1);
  });

  it("rejects an unknown status filter", async () => {
    const { app } = setup();
    const res = await app.request("/api/runs?status=bogus");
    expect(res.status).toBe(400);
    expect(await errorCode(res)).toBe("validation_failed");
  });
});
