import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { AgentRunner, RunRepo } from "@hub/core";
import type { Run } from "@hub/shared";
import { createApp } from "./app.js";

function makeRun(): Run {
  return {
    id: "run-1",
    agentVersionId: "ver-1",
    conversationId: null,
    nodeId: null,
    status: "waiting_approval",
    priority: 50,
    input: "hello",
    output: null,
    error: null,
    metrics: null,
    createdAt: 1_000,
    startedAt: 1_100,
    finishedAt: null,
  };
}

function setup() {
  const getById = vi.fn<RunRepo["getById"]>();
  const decide = vi.fn<(runId: string, approved: boolean) => boolean>();
  const app = createApp({
    runner: { start: vi.fn<AgentRunner["start"]>(), cancel: vi.fn<AgentRunner["cancel"]>() },
    runs: { getById, list: vi.fn<RunRepo["list"]>(), listSteps: vi.fn<RunRepo["listSteps"]>() },
    approvals: { decide },
  });
  return { app, getById, decide };
}

const errorSchema = z.object({ error: z.object({ code: z.string() }) });

async function errorCode(res: Response): Promise<string> {
  const body: unknown = await res.json();
  return errorSchema.parse(body).error.code;
}

function post(app: ReturnType<typeof setup>["app"], decision: string): Promise<Response> {
  return Promise.resolve(
    app.request("/api/runs/run-1/approval", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision }),
    }),
  );
}

describe("approval route", () => {
  it("approves a waiting run", async () => {
    const { app, getById, decide } = setup();
    getById.mockResolvedValue(makeRun());
    decide.mockReturnValue(true);
    const res = await post(app, "approve");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ decided: true });
    expect(decide).toHaveBeenCalledWith("run-1", true);
  });

  it("denies a waiting run", async () => {
    const { app, getById, decide } = setup();
    getById.mockResolvedValue(makeRun());
    decide.mockReturnValue(true);
    const res = await post(app, "deny");
    expect(res.status).toBe(200);
    expect(decide).toHaveBeenCalledWith("run-1", false);
  });

  it("answers 404 for an unknown run", async () => {
    const { app, getById, decide } = setup();
    getById.mockResolvedValue(null);
    const res = await post(app, "approve");
    expect(res.status).toBe(404);
    expect(decide).not.toHaveBeenCalled();
  });

  it("answers 409 when the run is not waiting", async () => {
    const { app, getById, decide } = setup();
    getById.mockResolvedValue(makeRun());
    decide.mockReturnValue(false);
    const res = await post(app, "approve");
    expect(res.status).toBe(409);
    expect(await errorCode(res)).toBe("no_pending_approval");
  });

  it("rejects an unknown decision", async () => {
    const { app } = setup();
    const res = await post(app, "maybe");
    expect(res.status).toBe(400);
    expect(await errorCode(res)).toBe("validation_failed");
  });
});
