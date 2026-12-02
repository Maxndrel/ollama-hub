import { z } from "zod";
import { ApiError, apiGet, apiJson, authHeaders, rawFetch } from "./api";
import { createSseParser } from "./sse";

export const runStatusSchema = z.enum([
  "queued",
  "running",
  "waiting_approval",
  "succeeded",
  "failed",
  "cancelled",
]);
export type RunStatus = z.infer<typeof runStatusSchema>;

const metricsSchema = z.object({
  promptTokens: z.number(),
  completionTokens: z.number(),
  durationMs: z.number(),
});

const runSchema = z.object({
  id: z.string(),
  agentVersionId: z.string(),
  status: runStatusSchema,
  priority: z.number(),
  input: z.string(),
  output: z.string().nullable(),
  error: z.string().nullable(),
  metrics: metricsSchema.nullable(),
  createdAt: z.number(),
  startedAt: z.number().nullable(),
  finishedAt: z.number().nullable(),
});
export type RunSummary = z.infer<typeof runSchema>;

const stepSchema = z.object({
  id: z.string(),
  runId: z.string(),
  idx: z.number(),
  type: z.enum(["model", "tool_call", "tool_result", "approval"]),
  payload: z.unknown(),
  durationMs: z.number().nullable(),
  createdAt: z.number(),
});
export type RunStepEntry = z.infer<typeof stepSchema>;

const runDetailSchema = runSchema.extend({ steps: z.array(stepSchema) });
export type RunDetail = z.infer<typeof runDetailSchema>;

export const modelPayloadSchema = z.object({
  step: z.number(),
  content: z.string(),
  thinking: z.string().optional(),
  toolCalls: z.array(z.object({ name: z.string(), arguments: z.unknown() })),
});
export type ModelPayload = z.infer<typeof modelPayloadSchema>;

export const toolPayloadSchema = z.object({
  name: z.string(),
  arguments: z.unknown(),
  ok: z.boolean(),
  content: z.string(),
});
export type ToolPayload = z.infer<typeof toolPayloadSchema>;

const cancelResultSchema = z.object({ cancelled: z.boolean() });
export type CancelResult = z.infer<typeof cancelResultSchema>;

const runEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("approval_required"),
    name: z.string(),
    arguments: z.unknown(),
  }),
  z.object({
    type: z.literal("approval_result"),
    name: z.string(),
    approved: z.boolean(),
    reason: z.string().optional(),
  }),
  z.object({ type: z.literal("run"), runId: z.string() }),
  z.object({ type: z.literal("queued"), jobId: z.string(), position: z.number() }),
  z.object({ type: z.literal("started"), jobId: z.string(), expectModelLoad: z.boolean() }),
  z.object({ type: z.literal("step"), step: z.number(), maxSteps: z.number() }),
  z.object({ type: z.literal("thinking"), delta: z.string() }),
  z.object({ type: z.literal("content"), delta: z.string() }),
  z.object({ type: z.literal("tool_call"), name: z.string(), arguments: z.unknown() }),
  z.object({
    type: z.literal("tool_result"),
    name: z.string(),
    ok: z.boolean(),
    content: z.string(),
  }),
  z.object({
    type: z.literal("done"),
    runId: z.string(),
    output: z.string(),
    metrics: metricsSchema,
  }),
  z.object({
    type: z.literal("error"),
    code: z.string(),
    message: z.string(),
    retryable: z.boolean().optional(),
  }),
]);
export type RunEvent = z.infer<typeof runEventSchema>;

export function isActiveStatus(status: RunStatus): boolean {
  return status === "queued" || status === "running" || status === "waiting_approval";
}

export const approvalPayloadSchema = z.object({
  state: z.enum(["requested", "approved", "denied"]),
  name: z.string(),
  arguments: z.unknown(),
  reason: z.string().optional(),
});
export type ApprovalPayload = z.infer<typeof approvalPayloadSchema>;

/** The open question of a run that is waiting for approval, read from its saved steps. */
export function pendingApproval(run: RunDetail): ApprovalPayload | null {
  if (run.status !== "waiting_approval") {
    return null;
  }
  for (const step of [...run.steps].reverse()) {
    if (step.type !== "approval") {
      continue;
    }
    const parsed = approvalPayloadSchema.safeParse(step.payload);
    return parsed.success && parsed.data.state === "requested" ? parsed.data : null;
  }
  return null;
}

export function decideApproval(runId: string, decision: "approve" | "deny"): Promise<unknown> {
  return apiJson(
    "POST",
    `/api/runs/${encodeURIComponent(runId)}/approval`,
    { decision },
    z.object({ decided: z.boolean() }),
  );
}

export function listRuns(): Promise<RunSummary[]> {
  return apiGet("/api/runs?limit=50", z.array(runSchema));
}

export function getRun(id: string): Promise<RunDetail> {
  return apiGet(`/api/runs/${encodeURIComponent(id)}`, runDetailSchema);
}

export function cancelRun(id: string): Promise<CancelResult> {
  return apiJson("POST", `/api/runs/${encodeURIComponent(id)}/cancel`, {}, cancelResultSchema);
}

export interface StreamRunParams {
  readonly agentId: string;
  readonly input: string;
  /** Aborting only closes this viewer. The run keeps going on the gateway. */
  readonly signal: AbortSignal;
  readonly onEvent: (event: RunEvent) => void;
}

/** POST /api/agents/:id/runs and read the SSE reply until it ends. */
export async function streamRun(params: StreamRunParams): Promise<void> {
  const response = await rawFetch(`/api/agents/${encodeURIComponent(params.agentId)}/runs`, {
    method: "POST",
    headers: authHeaders(true),
    body: JSON.stringify({ input: params.input }),
    signal: params.signal,
  });

  if (response.body === null) {
    throw new ApiError(0, "empty_stream", "The gateway returned no stream.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const parse = createSseParser();

  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    for (const message of parse(decoder.decode(value, { stream: true }))) {
      let json: unknown;
      try {
        json = JSON.parse(message.data);
      } catch {
        continue;
      }
      const parsed = runEventSchema.safeParse(json);
      if (parsed.success) {
        params.onEvent(parsed.data);
      }
    }
  }
}
