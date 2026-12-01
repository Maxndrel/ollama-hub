import { z } from "zod";
import {
  BackendError,
  BackendOverloadedError,
  BackendProtocolError,
  BackendUnavailableError,
  ModelNotFoundError,
  RequestAbortedError,
  type BackendHealth,
  type ChatEvent,
  type ChatMessage,
  type ChatMetrics,
  type ChatRequest,
  type ModelBackend,
  type ModelDetails,
  type ModelInfo,
  type PullProgress,
  type RunningModelInfo,
} from "@hub/core";

const NS_PER_MS = 1_000_000;
const NS_PER_SECOND = 1_000_000_000;

const detailsSchema = z.object({
  family: z.string().nullish(),
  parameter_size: z.string().nullish(),
  quantization_level: z.string().nullish(),
});

const tagsSchema = z.object({
  models: z.array(
    z.object({
      name: z.string(),
      size: z.number(),
      modified_at: z.string().nullish(),
      details: detailsSchema.nullish(),
    }),
  ),
});

const psSchema = z.object({
  models: z.array(
    z.object({
      name: z.string(),
      size: z.number(),
      size_vram: z.number().nullish(),
      expires_at: z.string().nullish(),
    }),
  ),
});

const showSchema = z.object({
  capabilities: z.array(z.string()).nullish(),
  details: detailsSchema.nullish(),
});

const versionSchema = z.object({ version: z.string() });

const chatChunkSchema = z.object({
  message: z
    .object({
      content: z.string().nullish(),
      thinking: z.string().nullish(),
      tool_calls: z
        .array(
          z.object({
            function: z.object({
              name: z.string(),
              arguments: z.record(z.string(), z.unknown()).nullish(),
            }),
          }),
        )
        .nullish(),
    })
    .optional(),
  done: z.boolean().optional(),
  done_reason: z.string().nullish(),
  total_duration: z.number().optional(),
  load_duration: z.number().optional(),
  prompt_eval_count: z.number().optional(),
  eval_count: z.number().optional(),
  eval_duration: z.number().optional(),
  error: z.string().optional(),
});
type ChatChunk = z.infer<typeof chatChunkSchema>;

const pullChunkSchema = z.object({
  status: z.string().optional(),
  digest: z.string().nullish(),
  total: z.number().nullish(),
  completed: z.number().nullish(),
  error: z.string().optional(),
});

const errorBodySchema = z.object({ error: z.string() });

export interface OllamaBackendOptions {
  readonly baseUrl: string;
  readonly defaultKeepAlive?: string | number | undefined;
  /** Timeout for non-streaming calls (list, show, delete, version). */
  readonly requestTimeoutMs?: number | undefined;
  /** Injectable for tests. */
  readonly fetch?: typeof fetch | undefined;
}

interface RequestSpec {
  readonly method: "GET" | "POST" | "DELETE";
  readonly body?: unknown;
  readonly signal?: AbortSignal | undefined;
  readonly timeoutMs?: number | undefined;
  /** Used to name the model in "not found" errors. */
  readonly model?: string | undefined;
}

function parseWith<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new BackendProtocolError(`Unexpected ${what} from Ollama: ${result.error.message}`);
  }
  return result.data;
}

function parseTimestamp(value: string | null | undefined): number | undefined {
  if (value === null || value === undefined) {
    return undefined;
  }
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? undefined : parsed;
}

function nonEmpty(value: string | null | undefined): string | undefined {
  return value === null || value === undefined || value.length === 0 ? undefined : value;
}

function mapError(
  error: unknown,
  callerSignal: AbortSignal | undefined,
  baseUrl: string,
): BackendError {
  if (error instanceof BackendError) {
    return error;
  }
  if (callerSignal?.aborted === true) {
    return new RequestAbortedError("Request aborted", error);
  }
  if (error instanceof Error && error.name === "AbortError") {
    return new RequestAbortedError("Request aborted", error);
  }
  if (error instanceof Error && error.name === "TimeoutError") {
    return new BackendUnavailableError(`Ollama at ${baseUrl} timed out`, error);
  }
  return new BackendUnavailableError(`Cannot reach Ollama at ${baseUrl}`, error);
}

function extractErrorMessage(text: string): string | undefined {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  try {
    const parsed = errorBodySchema.safeParse(JSON.parse(trimmed));
    if (parsed.success) {
      return parsed.data.error;
    }
  } catch {
    // not JSON; fall through to the raw text
  }
  return trimmed.slice(0, 200);
}

async function errorFromResponse(
  response: Response,
  model: string | undefined,
): Promise<BackendError> {
  const text = await response.text().catch(() => "");
  const detail = extractErrorMessage(text);
  if (response.status === 404) {
    return new ModelNotFoundError(detail ?? `Not found: ${model ?? "resource"}`, model);
  }
  if (response.status === 503) {
    return new BackendOverloadedError(detail ?? "Ollama is overloaded (HTTP 503)");
  }
  const suffix = detail === undefined ? "" : `: ${detail}`;
  return new BackendProtocolError(`Ollama returned HTTP ${String(response.status)}${suffix}`);
}

async function readJson(response: Response, what: string): Promise<unknown> {
  try {
    return await response.json();
  } catch (error) {
    throw new BackendProtocolError(`Ollama sent invalid JSON for ${what}`, error);
  }
}

function requireBody(response: Response): ReadableStream<Uint8Array> {
  if (response.body === null) {
    throw new BackendProtocolError("Ollama returned an empty response body");
  }
  return response.body;
}

function parseJsonLine(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch (error) {
    throw new BackendProtocolError("Ollama sent a malformed stream line", error);
  }
}

/** Reads newline-delimited JSON, tolerating lines split across network chunks. */
async function* readNdjson(body: ReadableStream<Uint8Array>): AsyncGenerator {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      let newline = buffer.indexOf("\n");
      while (newline !== -1) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line.length > 0) {
          yield parseJsonLine(line);
        }
        newline = buffer.indexOf("\n");
      }
    }
    buffer += decoder.decode();
    const rest = buffer.trim();
    if (rest.length > 0) {
      yield parseJsonLine(rest);
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // stream already closed or errored
    }
  }
}

function toWireMessage(message: ChatMessage): Record<string, unknown> {
  return {
    role: message.role,
    content: message.content,
    ...(message.thinking !== undefined ? { thinking: message.thinking } : {}),
    ...(message.toolCalls !== undefined && message.toolCalls.length > 0
      ? {
          tool_calls: message.toolCalls.map((call) => ({
            function: { name: call.name, arguments: call.arguments },
          })),
        }
      : {}),
    ...(message.toolName !== undefined ? { tool_name: message.toolName } : {}),
  };
}

function toMetrics(chunk: ChatChunk): ChatMetrics {
  const completionTokens = chunk.eval_count ?? 0;
  const evalNs = chunk.eval_duration ?? 0;
  return {
    promptTokens: chunk.prompt_eval_count ?? 0,
    completionTokens,
    totalDurationMs: (chunk.total_duration ?? 0) / NS_PER_MS,
    loadDurationMs: (chunk.load_duration ?? 0) / NS_PER_MS,
    tokensPerSecond: evalNs > 0 ? completionTokens / (evalNs / NS_PER_SECOND) : 0,
  };
}

export class OllamaBackend implements ModelBackend {
  private readonly baseUrl: string;
  private readonly defaultKeepAlive: string | number | undefined;
  private readonly requestTimeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  public constructor(options: OllamaBackendOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.defaultKeepAlive = options.defaultKeepAlive;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 15_000;
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
  }

  public async health(): Promise<BackendHealth> {
    try {
      const data = await this.getJson("/api/version", versionSchema, "version response");
      return { ok: true, version: data.version };
    } catch (error) {
      if (error instanceof BackendError) {
        return { ok: false };
      }
      throw error;
    }
  }

  public async listModels(): Promise<readonly ModelInfo[]> {
    const data = await this.getJson("/api/tags", tagsSchema, "model list");
    return data.models.map((model) => ({
      name: model.name,
      sizeBytes: model.size,
      parameterSize: model.details?.parameter_size ?? undefined,
      quantization: model.details?.quantization_level ?? undefined,
      family: model.details?.family ?? undefined,
      modifiedAt: parseTimestamp(model.modified_at) ?? 0,
    }));
  }

  public async listRunning(): Promise<readonly RunningModelInfo[]> {
    const data = await this.getJson("/api/ps", psSchema, "running models");
    return data.models.map((model) => ({
      name: model.name,
      sizeBytes: model.size,
      sizeVramBytes: model.size_vram ?? 0,
      expiresAt: parseTimestamp(model.expires_at),
    }));
  }

  public async showModel(name: string): Promise<ModelDetails> {
    const response = await this.request("/api/show", {
      method: "POST",
      body: { model: name },
      timeoutMs: this.requestTimeoutMs,
      model: name,
    });
    const data = parseWith(showSchema, await readJson(response, "model details"), "model details");
    return {
      name,
      capabilities: data.capabilities ?? [],
      family: data.details?.family ?? undefined,
      parameterSize: data.details?.parameter_size ?? undefined,
      quantization: data.details?.quantization_level ?? undefined,
    };
  }

  public async *chat(request: ChatRequest, signal?: AbortSignal): AsyncGenerator<ChatEvent> {
    const keepAlive = request.keepAlive ?? this.defaultKeepAlive;
    const options = request.options;
    const body = {
      model: request.model,
      messages: request.messages.map(toWireMessage),
      stream: true,
      ...(request.tools !== undefined && request.tools.length > 0
        ? {
            tools: request.tools.map((tool) => ({
              type: "function",
              function: {
                name: tool.name,
                description: tool.description,
                parameters: tool.parameters,
              },
            })),
          }
        : {}),
      ...(request.think !== undefined ? { think: request.think } : {}),
      ...(options !== undefined
        ? {
            options: {
              ...(options.numCtx !== undefined ? { num_ctx: options.numCtx } : {}),
              ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
              ...(options.topP !== undefined ? { top_p: options.topP } : {}),
              ...(options.numPredict !== undefined ? { num_predict: options.numPredict } : {}),
              ...(options.stop !== undefined ? { stop: options.stop } : {}),
            },
          }
        : {}),
      ...(keepAlive !== undefined ? { keep_alive: keepAlive } : {}),
      ...(request.format !== undefined ? { format: request.format } : {}),
    };

    const response = await this.request("/api/chat", {
      method: "POST",
      body,
      signal,
      model: request.model,
    });

    try {
      for await (const raw of readNdjson(requireBody(response))) {
        const chunk = parseWith(chatChunkSchema, raw, "chat chunk");
        if (chunk.error !== undefined) {
          throw new BackendProtocolError(`Ollama stream error: ${chunk.error}`);
        }

        const thinking = nonEmpty(chunk.message?.thinking);
        if (thinking !== undefined) {
          yield { type: "thinking", delta: thinking };
        }
        const content = nonEmpty(chunk.message?.content);
        if (content !== undefined) {
          yield { type: "content", delta: content };
        }
        const calls = chunk.message?.tool_calls;
        if (calls !== undefined && calls !== null && calls.length > 0) {
          yield {
            type: "tool_calls",
            calls: calls.map((call) => ({
              name: call.function.name,
              arguments: call.function.arguments ?? {},
            })),
          };
        }
        if (chunk.done === true) {
          yield {
            type: "done",
            metrics: toMetrics(chunk),
            doneReason: chunk.done_reason ?? "unknown",
          };
          return;
        }
      }
    } catch (error) {
      throw mapError(error, signal, this.baseUrl);
    }
    throw new BackendProtocolError("Ollama stream ended before a done message");
  }

  public async *pullModel(name: string, signal?: AbortSignal): AsyncGenerator<PullProgress> {
    const response = await this.request("/api/pull", {
      method: "POST",
      body: { model: name, stream: true },
      signal,
      model: name,
    });
    try {
      for await (const raw of readNdjson(requireBody(response))) {
        const chunk = parseWith(pullChunkSchema, raw, "pull progress");
        if (chunk.error !== undefined) {
          throw new BackendProtocolError(`Pull failed: ${chunk.error}`);
        }
        yield {
          status: chunk.status ?? "",
          digest: chunk.digest ?? undefined,
          completed: chunk.completed ?? undefined,
          total: chunk.total ?? undefined,
        };
      }
    } catch (error) {
      throw mapError(error, signal, this.baseUrl);
    }
  }

  public async deleteModel(name: string): Promise<void> {
    const response = await this.request("/api/delete", {
      method: "DELETE",
      body: { model: name },
      timeoutMs: this.requestTimeoutMs,
      model: name,
    });
    await response.text();
  }

  private async getJson<T>(path: string, schema: z.ZodType<T>, what: string): Promise<T> {
    const response = await this.request(path, {
      method: "GET",
      timeoutMs: this.requestTimeoutMs,
    });
    return parseWith(schema, await readJson(response, what), what);
  }

  private async request(path: string, spec: RequestSpec): Promise<Response> {
    const signals: AbortSignal[] = [];
    if (spec.signal !== undefined) {
      signals.push(spec.signal);
    }
    if (spec.timeoutMs !== undefined) {
      signals.push(AbortSignal.timeout(spec.timeoutMs));
    }
    const first = signals[0];
    const signal = signals.length > 1 ? AbortSignal.any(signals) : first;

    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method: spec.method,
        headers: { "content-type": "application/json" },
        ...(spec.body !== undefined ? { body: JSON.stringify(spec.body) } : {}),
        ...(signal !== undefined ? { signal } : {}),
      });
    } catch (error) {
      throw mapError(error, spec.signal, this.baseUrl);
    }
    if (!response.ok) {
      throw await errorFromResponse(response, spec.model);
    }
    return response;
  }
}
