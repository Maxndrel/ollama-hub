import {
  effectiveReserve,
  type ModelSettingsResolver,
  type ResolvedModelSettings,
} from "./model-settings.js";
import type { InferenceMetrics, JsonObject, JsonValue, RunStatus } from "@hub/shared";
import { jsonValueSchema } from "@hub/shared";
import { AsyncChannel } from "./async-channel.js";
import type {
  ChatMessage,
  ChatMetrics,
  ModelBackend,
  ToolCallRequest,
  ToolDefinition,
} from "./backend.js";
import { BackendProtocolError } from "./backend-errors.js";
import { describeChatError, type ChatErrorInfo } from "./chat-service.js";
import { ContextTooLargeError, estimateMessageTokens, estimateTokens } from "./context.js";
import type { JobContext, JobHandle, JobQueue } from "./queue.js";
import type { AgentRepo, RunRepo } from "./repositories.js";
import type { AgentVersion } from "@hub/shared";

const MAX_CALLS_PER_STEP = 4;

export type RunToolPermission = "read" | "write" | "dangerous";

export interface RunToolResult {
  readonly ok: boolean;
  readonly content: string;
}

/** What the runner needs from a tool registry. The gateway adapts @hub/tools to this. */
export interface RunToolExecutor {
  definitions(names: readonly string[]): readonly ToolDefinition[];
  permission(name: string): RunToolPermission | undefined;
  execute(name: string, args: unknown, signal: AbortSignal): Promise<RunToolResult>;
}

/** What the runner asks the host before it runs a "write" tool. */
export interface ApprovalRequest {
  readonly runId: string;
  readonly name: string;
  readonly arguments: JsonValue;
  /** Aborted when the run is cancelled. Reject with RequestAbortedError when it fires. */
  readonly signal: AbortSignal;
}

export type ApprovalDecision =
  { readonly approved: true } | { readonly approved: false; readonly reason: string };

export type ApprovalHandler = (request: ApprovalRequest) => Promise<ApprovalDecision>;

export type RunEvent =
  | { readonly type: "run"; readonly runId: string }
  | { readonly type: "queued"; readonly jobId: string; readonly position: number }
  | { readonly type: "started"; readonly jobId: string; readonly expectModelLoad: boolean }
  | { readonly type: "step"; readonly step: number; readonly maxSteps: number }
  | { readonly type: "thinking"; readonly delta: string }
  | { readonly type: "content"; readonly delta: string }
  | { readonly type: "tool_call"; readonly name: string; readonly arguments: JsonValue }
  | {
      readonly type: "tool_result";
      readonly name: string;
      readonly ok: boolean;
      readonly content: string;
    }
  | { readonly type: "approval_required"; readonly name: string; readonly arguments: JsonValue }
  | {
      readonly type: "approval_result";
      readonly name: string;
      readonly approved: boolean;
      readonly reason?: string;
    }
  | {
      readonly type: "done";
      readonly runId: string;
      readonly output: string;
      readonly metrics: InferenceMetrics;
    }
  | ({ readonly type: "error" } & ChatErrorInfo);

export class AgentNotFoundError extends Error {
  public readonly kind = "agent_not_found";
  public readonly agentId: string;

  public constructor(agentId: string) {
    super(`Agent ${agentId} was not found`);
    this.name = "AgentNotFoundError";
    this.agentId = agentId;
  }
}

/** An expected way for a run to fail. The message is safe to show to the user. */
export class RunFailure extends Error {
  public readonly kind = "run_failure";

  public constructor(message: string) {
    super(message);
    this.name = "RunFailure";
  }
}

export interface StartRunRequest {
  readonly agentId: string;
  readonly input: string;
  readonly priority?: number | undefined;
}

export interface AgentRunHandle {
  readonly runId: string;
  /** Ends after a "done" or "error" event. Closing it early does NOT cancel the run. */
  readonly events: AsyncIterable<RunEvent>;
  cancel(reason?: string): void;
}

export interface AgentRunnerOptions {
  readonly backend: ModelBackend;
  readonly queue: JobQueue;
  readonly agents: Pick<AgentRepo, "getById">;
  readonly runs: Pick<RunRepo, "create" | "update" | "addStep" | "delete">;
  readonly tools: RunToolExecutor;
  /** Must stay fixed: changing num_ctx between requests makes Ollama reload the model. */
  readonly numCtx: number;
  /** Tokens kept free for each model reply. */
  readonly replyReserve: number;
  /** Per-model context and thinking. Without it, numCtx is used and thinking stays off. */
  readonly resolveSettings?: ModelSettingsResolver | undefined;
  readonly jobTimeoutMs?: number | null | undefined;
  /** IANA zone name added to every agent's system prompt. */
  readonly timeZone?: string | undefined;
  /**
   * Decides whether a "write" tool may run. Without it, write tools are refused.
   * The queue lane stays held while this waits, so the handler should enforce a timeout.
   */
  readonly approve?: ApprovalHandler | undefined;
  /** Called for unexpected failures only. */
  readonly onError?: ((error: unknown, context: { readonly runId: string }) => void) | undefined;
}

interface RunOutcome {
  readonly output: string;
  readonly metrics: InferenceMetrics;
}

interface RunPlan {
  readonly runId: string;
  readonly version: AgentVersion;
  readonly input: string;
  readonly channel: AsyncChannel<RunEvent>;
  readonly allowed: ReadonlySet<string>;
  readonly definitions: readonly ToolDefinition[];
}

interface ModelTurn {
  readonly content: string;
  readonly thinking: string;
  readonly toolCalls: readonly ToolCallRequest[];
  readonly metrics: ChatMetrics;
}

function toJson(value: unknown): JsonValue {
  const parsed = jsonValueSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function systemMessage(
  version: AgentVersion,
  timeZone: string | undefined,
): ChatMessage | undefined {
  const parts = [version.systemPrompt.trim()];
  if (timeZone !== undefined) {
    parts.push(`The user's time zone is ${timeZone}.`);
  }
  const content = parts.filter((part) => part.length > 0).join("\n\n");
  return content.length === 0 ? undefined : { role: "system", content };
}

export class AgentRunner {
  private readonly backend: ModelBackend;
  private readonly queue: JobQueue;
  private readonly agents: AgentRunnerOptions["agents"];
  private readonly runs: AgentRunnerOptions["runs"];
  private readonly tools: RunToolExecutor;
  private readonly numCtx: number;
  private readonly replyReserve: number;
  private readonly jobTimeoutMs: number | null | undefined;
  private readonly onError: AgentRunnerOptions["onError"];
  private readonly approve: AgentRunnerOptions["approve"];
  private readonly timeZone: string | undefined;
  private readonly resolveSettings: ModelSettingsResolver | undefined;
  private readonly active = new Map<string, JobHandle<RunOutcome>>();

  public constructor(options: AgentRunnerOptions) {
    if (!Number.isInteger(options.numCtx) || options.numCtx < 1) {
      throw new RangeError("numCtx must be a positive integer");
    }
    if (
      !Number.isInteger(options.replyReserve) ||
      options.replyReserve < 0 ||
      options.replyReserve >= options.numCtx
    ) {
      throw new RangeError("replyReserve must be an integer from 0 up to numCtx - 1");
    }
    this.backend = options.backend;
    this.queue = options.queue;
    this.agents = options.agents;
    this.runs = options.runs;
    this.tools = options.tools;
    this.numCtx = options.numCtx;
    this.replyReserve = options.replyReserve;
    this.jobTimeoutMs = options.jobTimeoutMs;
    this.onError = options.onError;
    this.approve = options.approve;
    this.timeZone = options.timeZone;
    this.resolveSettings = options.resolveSettings;
  }

  /**
   * Creates the run and queues it. Throws before anything is kept if the agent is
   * unknown, the task cannot fit the context window, or the queue is full.
   */
  public async start(request: StartRunRequest): Promise<AgentRunHandle> {
    const found = await this.agents.getById(request.agentId);
    const version = found?.version ?? null;
    if (found === null || version === null) {
      throw new AgentNotFoundError(request.agentId);
    }

    const definitions = this.tools.definitions(version.tools);
    const system = systemMessage(version, this.timeZone);
    const fixedTokens =
      estimateMessageTokens({ role: "user", content: request.input }) +
      (system === undefined ? 0 : estimateMessageTokens(system)) +
      estimateTokens(JSON.stringify(definitions));
    const fit = await this.settingsFor(version.model);
    const budget = fit.numCtx - effectiveReserve(this.replyReserve, fit.numCtx);
    if (fixedTokens > budget) {
      throw new ContextTooLargeError(fixedTokens, budget);
    }

    const run = await this.runs.create({
      agentVersionId: version.id,
      input: request.input,
      ...(request.priority === undefined ? {} : { priority: request.priority }),
    });

    // Closing the viewer must not cancel the run: it is saved and can be read later.
    const channel = new AsyncChannel<RunEvent>(() => undefined);
    const plan: RunPlan = {
      runId: run.id,
      version,
      input: request.input,
      channel,
      allowed: new Set(version.tools),
      definitions,
    };

    let handle: JobHandle<RunOutcome>;
    try {
      handle = this.queue.enqueue({
        model: version.model,
        label: `run:${run.id}`,
        priority: run.priority,
        timeoutMs: this.jobTimeoutMs,
        run: (context) => this.execute(context, plan),
      });
    } catch (error) {
      try {
        await this.runs.delete(run.id);
      } catch {
        // Best effort: the original error is the one worth reporting.
      }
      throw error;
    }

    channel.push({ type: "run", runId: run.id });
    this.track(handle, run.id, channel);
    return {
      runId: run.id,
      events: channel,
      cancel: (reason) => {
        handle.cancel(reason);
      },
    };
  }

  private settingsFor(model: string): Promise<ResolvedModelSettings> {
    if (this.resolveSettings !== undefined) {
      return this.resolveSettings(model);
    }
    return Promise.resolve({ numCtx: this.numCtx, think: false, numPredict: undefined });
  }

  /** Cancels a queued or running run. Returns false if it is not active. */
  public cancel(runId: string, reason?: string): boolean {
    return this.active.get(runId)?.cancel(reason) ?? false;
  }

  private track(
    handle: JobHandle<RunOutcome>,
    runId: string,
    channel: AsyncChannel<RunEvent>,
  ): void {
    this.active.set(runId, handle);
    const snapshot = handle.snapshot();
    if (snapshot.state === "queued" && snapshot.position !== undefined) {
      channel.push({ type: "queued", jobId: handle.id, position: snapshot.position });
    }
    handle.subscribe((next) => {
      if (next.state === "queued" && next.position !== undefined) {
        channel.push({ type: "queued", jobId: next.id, position: next.position });
      }
    });
    void handle.result.then(
      (outcome) => this.onSuccess(runId, channel, outcome),
      (error: unknown) => this.onFailure(runId, channel, error),
    );
  }

  private async onSuccess(
    runId: string,
    channel: AsyncChannel<RunEvent>,
    outcome: RunOutcome,
  ): Promise<void> {
    this.active.delete(runId);
    try {
      await this.runs.update(runId, {
        status: "succeeded",
        output: outcome.output,
        error: null,
        metrics: outcome.metrics,
        finishedAt: Date.now(),
      });
      channel.push({ type: "done", runId, output: outcome.output, metrics: outcome.metrics });
    } catch (error) {
      this.onError?.(error, { runId });
      channel.push({
        type: "error",
        code: "internal_error",
        message: "The run finished but its result could not be saved.",
        retryable: false,
      });
    } finally {
      channel.close();
    }
  }

  private async onFailure(
    runId: string,
    channel: AsyncChannel<RunEvent>,
    error: unknown,
  ): Promise<void> {
    this.active.delete(runId);
    let info: ChatErrorInfo;
    if (error instanceof RunFailure) {
      info = { code: "run_failed", message: error.message, retryable: false };
    } else {
      info = describeChatError(error);
      if (info.code === "internal_error") {
        this.onError?.(error, { runId });
      }
    }
    const status: RunStatus = info.code === "cancelled" ? "cancelled" : "failed";
    try {
      await this.runs.update(runId, { status, error: info.message, finishedAt: Date.now() });
    } catch (updateError) {
      this.onError?.(updateError, { runId });
    }
    channel.push({ type: "error", ...info });
    channel.close();
  }

  private async execute(context: JobContext, plan: RunPlan): Promise<RunOutcome> {
    await this.runs.update(plan.runId, { status: "running", startedAt: Date.now() });
    plan.channel.push({
      type: "started",
      jobId: context.jobId,
      expectModelLoad: await this.modelNeedsLoad(plan.version.model),
    });

    const { version } = plan;
    const system = systemMessage(version, this.timeZone);
    const messages: ChatMessage[] = [
      ...(system === undefined ? [] : [system]),
      { role: "user", content: plan.input },
    ];
    const toolsTokens = estimateTokens(JSON.stringify(plan.definitions));
    const settings = await this.settingsFor(version.model);
    const budget = settings.numCtx - effectiveReserve(this.replyReserve, settings.numCtx);
    const totals = { promptTokens: 0, completionTokens: 0, durationMs: 0 };

    for (let step = 1; step <= version.maxSteps; step += 1) {
      const used = messages.reduce(
        (sum, message) => sum + estimateMessageTokens(message),
        toolsTokens,
      );
      if (used > budget) {
        throw new RunFailure(
          `The run outgrew the context window after ${String(step - 1)} steps. Try a narrower task.`,
        );
      }
      plan.channel.push({ type: "step", step, maxSteps: version.maxSteps });

      const started = performance.now();
      const turn = await this.modelTurn(plan, messages, context.signal, step, settings);
      const modelMs = Math.round(performance.now() - started);
      totals.promptTokens += turn.metrics.promptTokens;
      totals.completionTokens += turn.metrics.completionTokens;
      totals.durationMs += Math.round(turn.metrics.totalDurationMs);

      const modelPayload: JsonObject = {
        step,
        content: turn.content,
        ...(turn.thinking.length > 0 ? { thinking: turn.thinking } : {}),
        toolCalls: turn.toolCalls.map((call) => ({
          name: call.name,
          arguments: toJson(call.arguments),
        })),
      };
      await this.saveStep(plan.runId, "model", modelPayload, modelMs);

      if (turn.toolCalls.length === 0) {
        const output = turn.content.trim();
        if (output.length === 0) {
          throw new RunFailure("The model finished without giving an answer.");
        }
        return { output, metrics: totals };
      }

      messages.push({ role: "assistant", content: turn.content, toolCalls: turn.toolCalls });
      let index = 0;
      for (const call of turn.toolCalls) {
        index += 1;
        const args = toJson(call.arguments);
        plan.channel.push({ type: "tool_call", name: call.name, arguments: args });
        const toolStarted = performance.now();
        const result =
          index > MAX_CALLS_PER_STEP
            ? {
                ok: false,
                content: `Too many tool calls in one step. At most ${String(MAX_CALLS_PER_STEP)} are allowed.`,
              }
            : await this.runTool(call, plan, context.signal);
        const toolMs = Math.round(performance.now() - toolStarted);
        plan.channel.push({
          type: "tool_result",
          name: call.name,
          ok: result.ok,
          content: result.content,
        });
        await this.saveStep(
          plan.runId,
          "tool_result",
          { name: call.name, arguments: args, ok: result.ok, content: result.content },
          toolMs,
        );
        messages.push({ role: "tool", content: result.content, toolName: call.name });
      }
    }
    throw new RunFailure(`Stopped after ${String(version.maxSteps)} steps without a final answer.`);
  }

  private async modelTurn(
    plan: RunPlan,
    messages: readonly ChatMessage[],
    signal: AbortSignal,
    step: number,
    settings: ResolvedModelSettings,
  ): Promise<ModelTurn> {
    const { params } = plan.version;
    let content = "";
    let thinking = "";
    let metrics: ChatMetrics | undefined;
    const toolCalls: ToolCallRequest[] = [];

    const stream = this.backend.chat(
      {
        model: plan.version.model,
        messages: messages.slice(),
        ...(plan.definitions.length > 0 ? { tools: plan.definitions } : {}),
        think: settings.think,
        options: {
          numCtx: settings.numCtx,
          numPredict: settings.numPredict,
          temperature: params.temperature,
          topP: params.topP,
        },
      },
      signal,
    );
    try {
      for await (const event of stream) {
        switch (event.type) {
          case "thinking":
            thinking += event.delta;
            plan.channel.push({ type: "thinking", delta: event.delta });
            break;
          case "content":
            content += event.delta;
            plan.channel.push({ type: "content", delta: event.delta });
            break;
          case "tool_calls":
            toolCalls.push(...event.calls);
            break;
          case "done":
            metrics = event.metrics;
            break;
        }
      }
    } catch (error) {
      await this.savePartial(plan.runId, step, content, thinking);
      throw error;
    }
    if (metrics === undefined) {
      throw new BackendProtocolError("The model server ended the stream without finishing");
    }
    return { content, thinking, toolCalls, metrics };
  }

  /** Keeps what the model had written when a turn is cut short (cancel, timeout, backend failure). */
  private async savePartial(
    runId: string,
    step: number,
    content: string,
    thinking: string,
  ): Promise<void> {
    if (content.length === 0 && thinking.length === 0) {
      return;
    }
    const payload: JsonObject = {
      step,
      content,
      ...(thinking.length > 0 ? { thinking } : {}),
      toolCalls: [],
      partial: true,
    };
    try {
      await this.saveStep(runId, "model", payload, null);
    } catch {
      // Best effort: the original failure is the one worth reporting.
    }
  }

  private async runTool(
    call: ToolCallRequest,
    plan: RunPlan,
    signal: AbortSignal,
  ): Promise<RunToolResult> {
    const { allowed } = plan;
    if (!allowed.has(call.name)) {
      const available = [...allowed].join(", ");
      return {
        ok: false,
        content: `The tool "${call.name}" is not available to this agent. Available tools: ${available.length > 0 ? available : "none"}.`,
      };
    }
    const permission = this.tools.permission(call.name);
    if (permission === undefined) {
      return { ok: false, content: `Unknown tool "${call.name}".` };
    }
    if (permission === "dangerous") {
      return { ok: false, content: `The tool "${call.name}" is not allowed to run.` };
    }
    if (permission === "write") {
      const approve = this.approve;
      if (approve === undefined) {
        return {
          ok: false,
          content: `The tool "${call.name}" needs approval, which is not available yet.`,
        };
      }
      const decision = await this.askApproval(approve, call, plan, signal);
      if (!decision.approved) {
        return {
          ok: false,
          content: `The user did not approve "${call.name}": ${decision.reason}`,
        };
      }
    }
    return this.tools.execute(call.name, call.arguments, signal);
  }

  /** Pauses the run until the host answers. Both sides are saved as steps, so a viewer can read them. */
  private async askApproval(
    approve: ApprovalHandler,
    call: ToolCallRequest,
    plan: RunPlan,
    signal: AbortSignal,
  ): Promise<ApprovalDecision> {
    const args = toJson(call.arguments);
    // The step goes in first, so a viewer that sees "waiting" can always find the question.
    await this.saveStep(
      plan.runId,
      "approval",
      { state: "requested", name: call.name, arguments: args },
      null,
    );
    await this.runs.update(plan.runId, { status: "waiting_approval" });
    plan.channel.push({ type: "approval_required", name: call.name, arguments: args });

    const started = performance.now();
    const decision = await approve({
      runId: plan.runId,
      name: call.name,
      arguments: args,
      signal,
    });
    const waitedMs = Math.round(performance.now() - started);

    await this.runs.update(plan.runId, { status: "running" });
    await this.saveStep(
      plan.runId,
      "approval",
      decision.approved
        ? { state: "approved", name: call.name }
        : { state: "denied", name: call.name, reason: decision.reason },
      waitedMs,
    );
    plan.channel.push({
      type: "approval_result",
      name: call.name,
      approved: decision.approved,
      ...(decision.approved ? {} : { reason: decision.reason }),
    });
    return decision;
  }

  private async saveStep(
    runId: string,
    type: "model" | "tool_result" | "approval",
    payload: JsonValue,
    durationMs: number | null,
  ): Promise<void> {
    // A null result means the run was deleted mid-flight; the loop just finishes quietly.
    await this.runs.addStep({ runId, type, payload, durationMs });
  }

  /** Asks Ollama what is loaded. If that fails, assume a load so the UI stays patient. */
  private async modelNeedsLoad(model: string): Promise<boolean> {
    try {
      const running = await this.backend.listRunning();
      return !running.some((entry) => entry.name === model || entry.name === `${model}:latest`);
    } catch {
      return true;
    }
  }
}
