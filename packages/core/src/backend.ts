export type ChatRole = "system" | "user" | "assistant" | "tool";

export interface ToolCallRequest {
  readonly name: string;
  readonly arguments: Readonly<Record<string, unknown>>;
}

export interface ChatMessage {
  readonly role: ChatRole;
  readonly content: string;
  readonly thinking?: string | undefined;
  readonly toolCalls?: readonly ToolCallRequest[] | undefined;
  /** Set on role "tool" messages: which tool produced this result. */
  readonly toolName?: string | undefined;
}

export interface ToolDefinition {
  readonly name: string;
  readonly description: string;
  /** JSON Schema describing the arguments object. */
  readonly parameters: Readonly<Record<string, unknown>>;
}

export interface ChatOptions {
  readonly numCtx?: number | undefined;
  readonly temperature?: number | undefined;
  readonly topP?: number | undefined;
  readonly numPredict?: number | undefined;
  readonly stop?: readonly string[] | undefined;
}

export interface ChatRequest {
  readonly model: string;
  readonly messages: readonly ChatMessage[];
  readonly tools?: readonly ToolDefinition[] | undefined;
  /** true/false forces thinking on/off; undefined uses the model default. */
  readonly think?: boolean | undefined;
  readonly options?: ChatOptions | undefined;
  readonly keepAlive?: string | number | undefined;
  /** "json" or a JSON Schema object for structured output. */
  readonly format?: "json" | Readonly<Record<string, unknown>> | undefined;
}

export interface ChatMetrics {
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly totalDurationMs: number;
  readonly loadDurationMs: number;
  readonly tokensPerSecond: number;
}

export type ChatEvent =
  | { readonly type: "thinking"; readonly delta: string }
  | { readonly type: "content"; readonly delta: string }
  | { readonly type: "tool_calls"; readonly calls: readonly ToolCallRequest[] }
  | { readonly type: "done"; readonly metrics: ChatMetrics; readonly doneReason: string };

export interface ModelInfo {
  readonly name: string;
  readonly sizeBytes: number;
  readonly parameterSize?: string | undefined;
  readonly quantization?: string | undefined;
  readonly family?: string | undefined;
  /** Epoch milliseconds. */
  readonly modifiedAt: number;
}

export interface RunningModelInfo {
  readonly name: string;
  readonly sizeBytes: number;
  readonly sizeVramBytes: number;
  /** Epoch milliseconds, when the server reports it. */
  readonly expiresAt?: number | undefined;
}

export interface ModelDetails {
  readonly name: string;
  /** e.g. "completion", "tools", "thinking" when the server reports them. */
  readonly capabilities: readonly string[];
  readonly family?: string | undefined;
  readonly parameterSize?: string | undefined;
  readonly quantization?: string | undefined;
}

export interface PullProgress {
  readonly status: string;
  readonly digest?: string | undefined;
  readonly completed?: number | undefined;
  readonly total?: number | undefined;
}

export interface BackendHealth {
  readonly ok: boolean;
  readonly version?: string | undefined;
}

export interface ModelBackend {
  health(): Promise<BackendHealth>;
  listModels(): Promise<readonly ModelInfo[]>;
  listRunning(): Promise<readonly RunningModelInfo[]>;
  showModel(name: string): Promise<ModelDetails>;
  chat(request: ChatRequest, signal?: AbortSignal): AsyncIterable<ChatEvent>;
  pullModel(name: string, signal?: AbortSignal): AsyncIterable<PullProgress>;
  deleteModel(name: string): Promise<void>;
}
