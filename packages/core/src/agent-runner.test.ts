import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import type { Agent, AgentVersion, Run, RunStep } from "@hub/shared";
import {
  AgentNotFoundError,
  AgentRunner,
  type AgentRunHandle,
  type RunEvent,
  type RunToolExecutor,
  type RunToolPermission,
  type ApprovalHandler,
} from "./agent-runner.js";
import type { ChatEvent, ChatRequest, ModelBackend } from "./backend.js";
import { RequestAbortedError } from "./backend-errors.js";
import { ContextTooLargeError } from "./context.js";
import { InMemoryJobQueue } from "./memory-queue.js";

interface Turn {
  readonly content?: string;
  readonly toolCalls?: readonly { name: string; arguments: Record<string, unknown> }[];
}

const metrics = {
  promptTokens: 10,
  completionTokens: 5,
  totalDurationMs: 100,
  loadDurationMs: 0,
  tokensPerSecond: 50,
};

function baseBackend(): ModelBackend {
  return {
    health: () => Promise.resolve({ ok: true }),
    listModels: () => Promise.resolve([]),
    listRunning: () => Promise.resolve([]),
    showModel: (name) => Promise.resolve({ name, capabilities: [] }),
    chat: () => {
      throw new Error("not used");
    },
    pullModel: () => {
      throw new Error("not used");
    },
    deleteModel: () => Promise.resolve(),
  };
}

function scriptedBackend(turns: readonly Turn[]): {
  readonly backend: ModelBackend;
  readonly requests: ChatRequest[];
} {
  const requests: ChatRequest[] = [];
  let index = 0;
  const backend: ModelBackend = {
    ...baseBackend(),
    chat: async function* (request): AsyncGenerator<ChatEvent> {
      await Promise.resolve();
      requests.push({ ...request, messages: [...request.messages] });
      const turn = turns[Math.min(index, turns.length - 1)];
      index += 1;
      if (turn === undefined) {
        throw new Error("no scripted turn");
      }
      if (turn.content !== undefined) {
        yield { type: "content", delta: turn.content };
      }
      if (turn.toolCalls !== undefined) {
        yield { type: "tool_calls", calls: turn.toolCalls };
      }
      yield { type: "done", metrics, doneReason: "stop" };
    },
  };
  return { backend, requests };
}

function fakeTools(permissions: Record<string, RunToolPermission>): {
  readonly tools: RunToolExecutor;
  readonly executed: string[];
} {
  const executed: string[] = [];
  const tools: RunToolExecutor = {
    definitions: (names) =>
      names
        .filter((name) => name in permissions)
        .map((name) => ({ name, description: name, parameters: { type: "object" } })),
    permission: (name) => permissions[name],
    execute: (name) => {
      executed.push(name);
      return Promise.resolve({ ok: true, content: `result of ${name}` });
    },
  };
  return { tools, executed };
}

interface SetupOptions {
  readonly backend: ModelBackend;
  readonly permissions?: Record<string, RunToolPermission>;
  readonly tools?: string[];
  readonly maxSteps?: number;
  readonly systemPrompt?: string;
  readonly numCtx?: number;
  readonly replyReserve?: number;
  readonly approve?: ApprovalHandler;
  readonly timeZone?: string;
}

const queues: InMemoryJobQueue[] = [];

afterEach(async () => {
  await Promise.all(queues.splice(0).map((queue) => queue.close()));
});

function setup(options: SetupOptions): {
  readonly runner: AgentRunner;
  readonly agentId: string;
  readonly runs: Map<string, Run>;
  readonly steps: RunStep[];
  readonly executed: string[];
} {
  const agentId = randomUUID();
  const version: AgentVersion = {
    id: randomUUID(),
    agentId,
    version: 1,
    model: "m",
    systemPrompt: options.systemPrompt ?? "Be brief.",
    params: {},
    tools: options.tools ?? ["current_time"],
    maxSteps: options.maxSteps ?? 5,
    createdAt: 0,
  };
  const agent: Agent = {
    id: agentId,
    userId: randomUUID(),
    name: "A",
    slug: "a",
    currentVersionId: version.id,
    createdAt: 0,
  };
  const runs = new Map<string, Run>();
  const steps: RunStep[] = [];
  const { tools, executed } = fakeTools(options.permissions ?? { current_time: "read" });
  const queue = new InMemoryJobQueue({ concurrency: 1, maxQueued: 4 });
  queues.push(queue);

  const runner = new AgentRunner({
    backend: options.backend,
    queue,
    agents: {
      getById: (id) => Promise.resolve(id === agentId ? { agent, version } : null),
    },
    runs: {
      create: (input) => {
        const run: Run = {
          id: randomUUID(),
          agentVersionId: input.agentVersionId,
          conversationId: null,
          nodeId: null,
          status: "queued",
          priority: input.priority ?? 50,
          input: input.input,
          output: null,
          error: null,
          metrics: null,
          createdAt: Date.now(),
          startedAt: null,
          finishedAt: null,
        };
        runs.set(run.id, run);
        return Promise.resolve(run);
      },
      update: (id, input) => {
        const current = runs.get(id);
        if (current === undefined) {
          return Promise.resolve(null);
        }
        const next: Run = {
          ...current,
          status: input.status ?? current.status,
          output: input.output === undefined ? current.output : input.output,
          error: input.error === undefined ? current.error : input.error,
          metrics: input.metrics === undefined ? current.metrics : input.metrics,
          startedAt: input.startedAt === undefined ? current.startedAt : input.startedAt,
          finishedAt: input.finishedAt === undefined ? current.finishedAt : input.finishedAt,
        };
        runs.set(id, next);
        return Promise.resolve(next);
      },
      addStep: (input) => {
        const step: RunStep = {
          id: randomUUID(),
          runId: input.runId,
          idx: steps.filter((existing) => existing.runId === input.runId).length,
          type: input.type,
          payload: input.payload,
          durationMs: input.durationMs ?? null,
          createdAt: Date.now(),
        };
        steps.push(step);
        return Promise.resolve(step);
      },
      delete: (id) => Promise.resolve(runs.delete(id)),
    },
    tools,
    numCtx: options.numCtx ?? 4096,
    replyReserve: options.replyReserve ?? 1024,
    approve: options.approve,
    timeZone: options.timeZone,
  });
  return { runner, agentId, runs, steps, executed };
}

async function collect(run: AgentRunHandle): Promise<RunEvent[]> {
  const events: RunEvent[] = [];
  for await (const event of run.events) {
    events.push(event);
  }
  return events;
}

const callTime: Turn = { toolCalls: [{ name: "current_time", arguments: {} }] };

describe("AgentRunner", () => {
  it("answers directly when the model calls no tools", async () => {
    const { backend, requests } = scriptedBackend([{ content: "Hello!" }]);
    const { runner, agentId, runs, steps } = setup({ backend });
    const run = await runner.start({ agentId, input: "Hi" });
    const events = await collect(run);

    expect(events.at(-1)).toMatchObject({ type: "done", output: "Hello!" });
    expect(runs.get(run.runId)).toMatchObject({ status: "succeeded", output: "Hello!" });
    expect(steps.map((step) => step.type)).toEqual(["model"]);
    expect(requests[0]).toMatchObject({
      model: "m",
      think: false,
      options: { numCtx: 4096 },
    });
    expect(requests[0]?.tools?.map((tool) => tool.name)).toEqual(["current_time"]);
    expect(requests[0]?.messages).toEqual([
      { role: "system", content: "Be brief." },
      { role: "user", content: "Hi" },
    ]);
  });

  it("runs a tool, feeds the result back and sums the metrics", async () => {
    const { backend, requests } = scriptedBackend([callTime, { content: "It is noon." }]);
    const { runner, agentId, runs, steps, executed } = setup({ backend });
    const run = await runner.start({ agentId, input: "What time is it?" });
    const events = await collect(run);

    expect(executed).toEqual(["current_time"]);
    expect(events.map((event) => event.type)).toContain("tool_result");
    expect(runs.get(run.runId)).toMatchObject({
      status: "succeeded",
      output: "It is noon.",
      metrics: { promptTokens: 20, completionTokens: 10, durationMs: 200 },
    });
    expect(steps.map((step) => step.type)).toEqual(["model", "tool_result", "model"]);
    const secondRequest = requests[1]?.messages ?? [];
    expect(secondRequest.at(-1)).toEqual({
      role: "tool",
      content: "result of current_time",
      toolName: "current_time",
    });
    expect(secondRequest.at(-2)?.role).toBe("assistant");
  });

  it("refuses a tool the agent was not granted, without running it", async () => {
    const { backend, requests } = scriptedBackend([
      { toolCalls: [{ name: "secret", arguments: {} }] },
      { content: "ok" },
    ]);
    const { runner, agentId, executed } = setup({
      backend,
      permissions: { current_time: "read", secret: "read" },
    });
    await collect(await runner.start({ agentId, input: "x" }));
    expect(executed).toEqual([]);
    expect(requests[1]?.messages.at(-1)?.content).toContain("not available to this agent");
  });

  it("refuses write tools until approvals exist", async () => {
    const { backend, requests } = scriptedBackend([
      { toolCalls: [{ name: "writer", arguments: {} }] },
      { content: "ok" },
    ]);
    const { runner, agentId, executed } = setup({
      backend,
      tools: ["writer"],
      permissions: { writer: "write" },
    });
    await collect(await runner.start({ agentId, input: "x" }));
    expect(executed).toEqual([]);
    expect(requests[1]?.messages.at(-1)?.content).toContain("needs approval");
  });

  it("pauses for approval, runs the write tool once approved and records the steps", async () => {
    const { backend, requests } = scriptedBackend([
      { toolCalls: [{ name: "writer", arguments: { name: "a.txt" } }] },
      { content: "saved" },
    ]);
    const seen: (string | undefined)[] = [];
    const holder: { runs?: Map<string, Run> } = {};
    const approve: ApprovalHandler = (request) => {
      seen.push(holder.runs?.get(request.runId)?.status);
      return Promise.resolve({ approved: true });
    };
    const ctx = setup({ backend, tools: ["writer"], permissions: { writer: "write" }, approve });
    holder.runs = ctx.runs;
    const run = await ctx.runner.start({ agentId: ctx.agentId, input: "x" });
    const events = await collect(run);

    expect(seen).toEqual(["waiting_approval"]);
    expect(ctx.executed).toEqual(["writer"]);
    expect(events.map((event) => event.type)).toEqual(
      expect.arrayContaining(["approval_required", "approval_result"]),
    );
    expect(ctx.runs.get(run.runId)).toMatchObject({ status: "succeeded", output: "saved" });
    expect(ctx.steps.map((step) => step.type)).toEqual([
      "model",
      "approval",
      "approval",
      "tool_result",
      "model",
    ]);
    expect(
      ctx.steps.filter((step) => step.type === "approval").map((step) => step.payload),
    ).toEqual([
      { state: "requested", name: "writer", arguments: { name: "a.txt" } },
      { state: "approved", name: "writer" },
    ]);
    expect(requests[1]?.messages.at(-1)?.content).toBe("result of writer");
  });

  it("tells the model when the user does not approve a write tool", async () => {
    const { backend, requests } = scriptedBackend([
      { toolCalls: [{ name: "writer", arguments: {} }] },
      { content: "ok, skipped" },
    ]);
    const approve: ApprovalHandler = () => Promise.resolve({ approved: false, reason: "Not now." });
    const ctx = setup({ backend, tools: ["writer"], permissions: { writer: "write" }, approve });
    const run = await ctx.runner.start({ agentId: ctx.agentId, input: "x" });
    await collect(run);

    expect(ctx.executed).toEqual([]);
    const toolMessage = requests[1]?.messages.at(-1)?.content;
    expect(toolMessage).toContain("did not approve");
    expect(toolMessage).toContain("Not now.");
    expect(ctx.runs.get(run.runId)?.status).toBe("succeeded");
    expect(
      ctx.steps.filter((step) => step.type === "approval").map((step) => step.payload),
    ).toEqual([
      { state: "requested", name: "writer", arguments: {} },
      { state: "denied", name: "writer", reason: "Not now." },
    ]);
  });

  it("cancels a run that is waiting for approval", async () => {
    const { backend } = scriptedBackend([{ toolCalls: [{ name: "writer", arguments: {} }] }]);
    const approve: ApprovalHandler = (request) =>
      new Promise<never>((_resolve, reject) => {
        request.signal.addEventListener("abort", () => {
          reject(new RequestAbortedError("Approval aborted", undefined));
        });
      });
    const ctx = setup({ backend, tools: ["writer"], permissions: { writer: "write" }, approve });
    const run = await ctx.runner.start({ agentId: ctx.agentId, input: "x" });
    const events: RunEvent[] = [];
    for await (const event of run.events) {
      events.push(event);
      if (event.type === "approval_required") {
        run.cancel("test");
      }
    }
    expect(events.at(-1)).toMatchObject({ type: "error", code: "cancelled" });
    expect(ctx.runs.get(run.runId)?.status).toBe("cancelled");
    expect(ctx.executed).toEqual([]);
  });

  it("never runs dangerous tools, even with an approval handler", async () => {
    const { backend, requests } = scriptedBackend([
      { toolCalls: [{ name: "wipe", arguments: {} }] },
      { content: "ok" },
    ]);
    const asked: string[] = [];
    const approve: ApprovalHandler = (request) => {
      asked.push(request.name);
      return Promise.resolve({ approved: true });
    };
    const ctx = setup({ backend, tools: ["wipe"], permissions: { wipe: "dangerous" }, approve });
    await collect(await ctx.runner.start({ agentId: ctx.agentId, input: "x" }));

    expect(asked).toEqual([]);
    expect(ctx.executed).toEqual([]);
    expect(requests[1]?.messages.at(-1)?.content).toContain("not allowed to run");
  });

  it("fails the run when the step cap is reached", async () => {
    const { backend } = scriptedBackend([callTime]);
    const { runner, agentId, runs, steps } = setup({ backend, maxSteps: 2 });
    const run = await runner.start({ agentId, input: "loop" });
    const events = await collect(run);

    expect(events.at(-1)).toMatchObject({ type: "error", code: "run_failed" });
    expect(runs.get(run.runId)).toMatchObject({ status: "failed" });
    expect(runs.get(run.runId)?.error).toContain("2 steps");
    expect(steps.map((step) => step.type)).toEqual([
      "model",
      "tool_result",
      "model",
      "tool_result",
    ]);
  });

  it("fails when the model gives an empty answer", async () => {
    const { backend } = scriptedBackend([{}]);
    const { runner, agentId, runs } = setup({ backend });
    const run = await runner.start({ agentId, input: "x" });
    await collect(run);
    expect(runs.get(run.runId)?.status).toBe("failed");
  });

  it("cancels a running run", async () => {
    const backend: ModelBackend = {
      ...baseBackend(),
      chat: async function* (_request, signal): AsyncGenerator<ChatEvent> {
        yield { type: "content", delta: "x" };
        await new Promise<never>((_resolve, reject) => {
          signal?.addEventListener("abort", () => {
            reject(new RequestAbortedError("Request aborted", undefined));
          });
        });
      },
    };
    const { runner, agentId, runs } = setup({ backend });
    const run = await runner.start({ agentId, input: "x" });
    const events: RunEvent[] = [];
    for await (const event of run.events) {
      events.push(event);
      if (event.type === "content") {
        run.cancel("test");
      }
    }
    expect(events.at(-1)).toMatchObject({ type: "error", code: "cancelled" });
    expect(runs.get(run.runId)?.status).toBe("cancelled");
  });

  it("keeps the text written so far when a run is cancelled mid-reply", async () => {
    const backend: ModelBackend = {
      ...baseBackend(),
      chat: async function* (_request, signal): AsyncGenerator<ChatEvent> {
        yield { type: "content", delta: "Once upon" };
        await new Promise<never>((_resolve, reject) => {
          signal?.addEventListener("abort", () => {
            reject(new RequestAbortedError("Request aborted", undefined));
          });
        });
      },
    };
    const { runner, agentId, runs, steps } = setup({ backend });
    const run = await runner.start({ agentId, input: "x" });
    for await (const event of run.events) {
      if (event.type === "content") {
        run.cancel("test");
      }
    }
    expect(runs.get(run.runId)?.status).toBe("cancelled");
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({
      type: "model",
      payload: { content: "Once upon", toolCalls: [], partial: true },
    });
  });

  it("tells the model the user's time zone", async () => {
    const { backend, requests } = scriptedBackend([{ content: "ok" }]);
    const { runner, agentId } = setup({ backend, timeZone: "Africa/Lagos" });
    await collect(await runner.start({ agentId, input: "Hi" }));
    expect(requests[0]?.messages[0]).toEqual({
      role: "system",
      content: "Be brief.\n\nThe user's time zone is Africa/Lagos.",
    });
  });

  it("rejects an unknown agent", async () => {
    const { backend } = scriptedBackend([{ content: "x" }]);
    const { runner } = setup({ backend });
    await expect(runner.start({ agentId: randomUUID(), input: "x" })).rejects.toThrow(
      AgentNotFoundError,
    );
  });

  it("rejects a task that cannot fit the context window before creating a run", async () => {
    const { backend } = scriptedBackend([{ content: "x" }]);
    const { runner, agentId, runs } = setup({ backend, numCtx: 600, replyReserve: 100 });
    await expect(runner.start({ agentId, input: "x".repeat(5000) })).rejects.toThrow(
      ContextTooLargeError,
    );
    expect(runs.size).toBe(0);
  });
});
