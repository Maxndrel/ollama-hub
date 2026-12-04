import {
  effectiveReserve,
  type ModelSettingsResolver,
  type ResolvedModelSettings,
  type ModelSettingsOverride,
} from "./model-settings.js";
import type {
  ChatStreamEvent,
  Conversation,
  InferenceMetrics,
  Message,
  SendMessageRequest,
} from "@hub/shared";
import { AsyncChannel } from "./async-channel.js";
import type { ChatMessage, ChatRequest, ModelBackend } from "./backend.js";
import {
  BackendOverloadedError,
  BackendProtocolError,
  BackendUnavailableError,
  ModelNotFoundError,
  RequestAbortedError,
} from "./backend-errors.js";
import { buildContext } from "./context.js";
import { JobPriority, type JobContext, type JobHandle, type JobQueue } from "./queue.js";
import { JobCancelledError, JobTimeoutError, QueueClosedError } from "./queue-errors.js";
import type { ListConversationsOptions, Storage } from "./repositories.js";

const TITLE_MAX_CHARS = 60;

export class ConversationNotFoundError extends Error {
  public readonly kind = "conversation_not_found";
  public readonly conversationId: string;

  public constructor(conversationId: string) {
    super(`Conversation ${conversationId} was not found`);
    this.name = "ConversationNotFoundError";
    this.conversationId = conversationId;
  }
}

export interface ChatErrorInfo {
  readonly code: string;
  readonly message: string;
  readonly retryable: boolean;
}

/** Turns any failure into something safe to show a client. Details never leak. */
export function describeChatError(error: unknown): ChatErrorInfo {
  if (error instanceof ModelNotFoundError) {
    return { code: "model_not_found", message: error.message, retryable: false };
  }
  if (error instanceof BackendOverloadedError) {
    return {
      code: "backend_overloaded",
      message: "The model server is busy. Try again shortly.",
      retryable: true,
    };
  }
  if (error instanceof BackendUnavailableError) {
    return {
      code: "backend_unavailable",
      message: "The model server is unreachable.",
      retryable: true,
    };
  }
  if (error instanceof JobTimeoutError) {
    return {
      code: "job_timeout",
      message: "The reply took too long and was stopped.",
      retryable: false,
    };
  }
  if (error instanceof JobCancelledError || error instanceof RequestAbortedError) {
    return { code: "cancelled", message: "The request was cancelled.", retryable: false };
  }
  if (error instanceof QueueClosedError) {
    return { code: "shutting_down", message: "The server is shutting down.", retryable: true };
  }
  if (error instanceof BackendProtocolError) {
    return {
      code: "backend_error",
      message: "The model server returned an unexpected response.",
      retryable: true,
    };
  }
  return {
    code: "internal_error",
    message: "Something went wrong while generating the reply.",
    retryable: false,
  };
}

/** First line of the message, whitespace collapsed, cut to a readable length. */
export function deriveTitle(message: string): string {
  const letters = Array.from(message.replace(/\s+/g, " ").trim());
  if (letters.length === 0) {
    return "New chat";
  }
  if (letters.length <= TITLE_MAX_CHARS) {
    return letters.join("");
  }
  return `${letters
    .slice(0, TITLE_MAX_CHARS - 1)
    .join("")
    .trimEnd()}…`;
}

/**
 * Stored messages to model input. System prompts are handled separately, empty
 * assistant stubs are skipped, and earlier "thinking" is never sent back.
 */
export function toChatHistory(stored: readonly Message[]): ChatMessage[] {
  const history: ChatMessage[] = [];
  for (const message of stored) {
    if (message.role === "system") {
      continue;
    }
    const hasToolCalls = message.toolCalls !== null && message.toolCalls.length > 0;
    if (message.role === "assistant" && message.content.length === 0 && !hasToolCalls) {
      continue;
    }
    history.push({
      role: message.role,
      content: message.content,
      ...(message.toolCalls === null
        ? {}
        : {
            toolCalls: message.toolCalls.map((call) => ({
              name: call.name,
              arguments: call.arguments,
            })),
          }),
      ...(message.toolName === null ? {} : { toolName: message.toolName }),
    });
  }
  return history;
}

export interface ChatRun {
  readonly conversationId: string;
  /** Ends after a "done" or "error" event. Stopping early cancels the run. */
  readonly events: AsyncIterable<ChatStreamEvent>;
  cancel(reason?: string): void;
}

export interface ConversationWithMessages {
  readonly conversation: Conversation;
  readonly messages: Message[];
}

export interface ListChatOptions {
  readonly limit?: number | undefined;
  readonly offset?: number | undefined;
}

export interface ChatService {
  /**
   * Validates, saves the user's message and queues the reply. Throws before anything
   * is kept if the conversation is unknown, the message cannot fit the context
   * window, or the queue is full.
   */
  start(request: SendMessageRequest): Promise<ChatRun>;
  listConversations(options?: ListChatOptions): Promise<Conversation[]>;
  getConversation(id: string): Promise<ConversationWithMessages>;
  renameConversation(id: string, title: string): Promise<Conversation>;
  /** Cancels anything still running for the conversation, then deletes it. */
  deleteConversation(id: string): Promise<void>;
}

export interface ChatErrorContext {
  readonly conversationId: string;
}

export interface ChatServiceOptions {
  readonly backend: ModelBackend;
  readonly queue: JobQueue;
  readonly storage: Pick<Storage, "conversations" | "messages">;
  readonly userId: string;
  readonly defaultModel: string;
  /** Must stay fixed: changing num_ctx between requests makes Ollama reload the model. */
  readonly numCtx: number;
  /** Tokens kept free for the reply when trimming history. */
  readonly replyReserve: number;
  /** Per-model context and thinking. Without it, numCtx is used and thinking defaults to off. */
  readonly resolveSettings?: ModelSettingsResolver | undefined;
  readonly jobTimeoutMs?: number | null | undefined;
  /** Called for unexpected failures only (not for busy, cancelled or missing-model cases). */
  readonly onError?: ((error: unknown, context: ChatErrorContext) => void) | undefined;
}

interface AdmitParams {
  readonly existing: Conversation | undefined;
  readonly request: SendMessageRequest;
  readonly model: string;
  readonly think: boolean;
  readonly numCtx: number;
  readonly numPredict: number | undefined;
  readonly messages: readonly ChatMessage[];
  readonly systemPrompt: string | undefined;
  readonly channel: AsyncChannel<ChatStreamEvent>;
}

interface RunPlan {
  readonly conversationId: string;
  readonly model: string;
  readonly messages: readonly ChatMessage[];
  readonly think: boolean;
  readonly numCtx: number;
  readonly numPredict: number | undefined;
  readonly channel: AsyncChannel<ChatStreamEvent>;
}

export class DefaultChatService implements ChatService {
  private readonly backend: ModelBackend;
  private readonly queue: JobQueue;
  private readonly conversations: Storage["conversations"];
  private readonly messages: Storage["messages"];
  private readonly userId: string;
  private readonly defaultModel: string;
  private readonly numCtx: number;
  private readonly replyReserve: number;
  private readonly jobTimeoutMs: number | null | undefined;
  private readonly onError: ChatServiceOptions["onError"];
  private readonly resolveSettings: ModelSettingsResolver | undefined;
  private readonly active = new Map<string, Set<JobHandle<void>>>();

  public constructor(options: ChatServiceOptions) {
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
    this.conversations = options.storage.conversations;
    this.messages = options.storage.messages;
    this.userId = options.userId;
    this.defaultModel = options.defaultModel;
    this.numCtx = options.numCtx;
    this.replyReserve = options.replyReserve;
    this.jobTimeoutMs = options.jobTimeoutMs;
    this.onError = options.onError;
    this.resolveSettings = options.resolveSettings;
  }

  public async start(request: SendMessageRequest): Promise<ChatRun> {
    const existing =
      request.conversationId === undefined
        ? undefined
        : await this.requireConversation(request.conversationId);
    const stored: Message[] =
      existing === undefined ? [] : await this.messages.list({ conversationId: existing.id });

    let systemPrompt: string | undefined;
    if (existing === undefined) {
      systemPrompt = request.systemPrompt?.trim();
    } else {
      const first = stored.at(0);
      systemPrompt = first?.role === "system" ? first.content : undefined;
    }
    if (systemPrompt?.length === 0) {
      systemPrompt = undefined;
    }

    const model = request.model ?? existing?.model ?? this.defaultModel;
    const settings = await this.settingsFor(model, { think: request.think });
    const { think, numCtx, numPredict } = settings;
    const context = buildContext({
      systemPrompt,
      history: [...toChatHistory(stored), { role: "user", content: request.message }],
      numCtx,
      replyReserve: effectiveReserve(this.replyReserve, numCtx),
    });

    let cancelRun: (reason?: string) => void = () => undefined;
    const channel = new AsyncChannel<ChatStreamEvent>(() => {
      cancelRun("The client stopped listening");
    });
    const { handle, conversationId } = await this.admit({
      existing,
      request,
      model,
      think,
      numCtx,
      numPredict,
      messages: context.messages,
      systemPrompt,
      channel,
    });
    cancelRun = (reason) => {
      handle.cancel(reason);
    };
    this.track(handle, conversationId, channel);

    return {
      conversationId,
      events: channel,
      cancel: (reason) => {
        cancelRun(reason);
      },
    };
  }

  public listConversations(options: ListChatOptions = {}): Promise<Conversation[]> {
    const query: ListConversationsOptions = {
      userId: this.userId,
      ...(options.limit === undefined ? {} : { limit: options.limit }),
      ...(options.offset === undefined ? {} : { offset: options.offset }),
    };
    return this.conversations.list(query);
  }

  public async getConversation(id: string): Promise<ConversationWithMessages> {
    const conversation = await this.requireConversation(id);
    const messages = await this.messages.list({ conversationId: id });
    return { conversation, messages };
  }

  public async renameConversation(id: string, title: string): Promise<Conversation> {
    await this.requireConversation(id);
    const updated = await this.conversations.update(id, { title });
    if (updated === null) {
      throw new ConversationNotFoundError(id);
    }
    return updated;
  }

  public async deleteConversation(id: string): Promise<void> {
    await this.requireConversation(id);
    for (const handle of [...(this.active.get(id) ?? [])]) {
      handle.cancel("The conversation was deleted");
    }
    await this.conversations.delete(id);
  }

  private async requireConversation(id: string): Promise<Conversation> {
    const conversation = await this.conversations.getById(id);
    if (conversation === null || conversation.userId !== this.userId) {
      throw new ConversationNotFoundError(id);
    }
    return conversation;
  }

  /** Saves what the request needs and queues the job. Undoes the saves if queueing fails. */
  private async admit(
    params: AdmitParams,
  ): Promise<{ handle: JobHandle<void>; conversationId: string }> {
    const created = params.existing === undefined;
    const conversation =
      params.existing ??
      (await this.conversations.create({
        userId: this.userId,
        title: deriveTitle(params.request.message),
        model: params.model,
      }));

    let userMessageId: string | undefined;
    try {
      if (created && params.systemPrompt !== undefined) {
        await this.messages.create({
          conversationId: conversation.id,
          role: "system",
          content: params.systemPrompt,
        });
      }
      const userMessage = await this.messages.create({
        conversationId: conversation.id,
        role: "user",
        content: params.request.message,
      });
      userMessageId = userMessage.id;
      if (!created) {
        await this.conversations.update(
          conversation.id,
          conversation.model === params.model ? {} : { model: params.model },
        );
      }

      params.channel.push({
        type: "conversation",
        conversationId: conversation.id,
        userMessageId: userMessage.id,
        title: conversation.title,
        created,
      });

      const plan: RunPlan = {
        conversationId: conversation.id,
        model: params.model,
        messages: params.messages,
        think: params.think,
        numCtx: params.numCtx,
        numPredict: params.numPredict,
        channel: params.channel,
      };
      const handle = this.queue.enqueue({
        model: params.model,
        label: `chat:${conversation.id}`,
        priority: JobPriority.interactive,
        timeoutMs: this.jobTimeoutMs,
        run: (context) => this.runChat(context, plan),
      });
      return { handle, conversationId: conversation.id };
    } catch (error) {
      await this.rollback(conversation.id, created, userMessageId, created ? undefined : conversation.model);
      throw error;
    }
  }

  private async rollback(
    conversationId: string,
    createdConversation: boolean,
    userMessageId: string | undefined,
    previousModel: string | undefined,
  ): Promise<void> {
    try {
      if (createdConversation) {
        await this.conversations.delete(conversationId);
      } else {
        if (userMessageId !== undefined) {
          await this.messages.delete(userMessageId);
        }
        if (previousModel !== undefined) {
          await this.conversations.update(conversationId, { model: previousModel });
        }
      }
    } catch {
      // Best effort: the original error is the one worth reporting.
    }
  }

  /** Connects queue progress and the final outcome to the event channel. */
  private track(
    handle: JobHandle<void>,
    conversationId: string,
    channel: AsyncChannel<ChatStreamEvent>,
  ): void {
    const handles = this.active.get(conversationId) ?? new Set<JobHandle<void>>();
    handles.add(handle);
    this.active.set(conversationId, handles);
    const release = (): void => {
      handles.delete(handle);
      if (handles.size === 0) {
        this.active.delete(conversationId);
      }
    };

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
      () => {
        release();
        channel.close();
      },
      (error: unknown) => {
        release();
        const described = describeChatError(error);
        if (described.code === "internal_error") {
          this.onError?.(error, { conversationId });
        }
        channel.push({ type: "error", ...described });
        channel.close();
      },
    );
  }

  private async runChat(context: JobContext, plan: RunPlan): Promise<void> {
    plan.channel.push({
      type: "started",
      jobId: context.jobId,
      expectModelLoad: await this.modelNeedsLoad(plan.model),
    });

    let content = "";
    let thinking = "";
    let persisted = false;
    try {
      const request: ChatRequest = {
        model: plan.model,
        messages: plan.messages,
        think: plan.think,
        options: { numCtx: plan.numCtx, numPredict: plan.numPredict },
      };
      for await (const event of this.backend.chat(request, context.signal)) {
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
            // Tool use arrives with agents in a later step; plain chat sends no tools.
            break;
          case "done": {
            const metrics: InferenceMetrics = {
              promptTokens: event.metrics.promptTokens,
              completionTokens: event.metrics.completionTokens,
              durationMs: Math.round(event.metrics.totalDurationMs),
            };
            const saved = await this.saveAssistant(plan.conversationId, content, thinking, metrics);
            persisted = true;
            if (saved !== undefined) {
              await this.conversations.update(plan.conversationId, {});
              plan.channel.push({
                type: "done",
                messageId: saved.id,
                doneReason: event.doneReason,
                metrics: {
                  ...metrics,
                  loadDurationMs: Math.round(event.metrics.loadDurationMs),
                  tokensPerSecond: event.metrics.tokensPerSecond,
                },
              });
            }
            return;
          }
        }
      }
      throw new BackendProtocolError("The model server ended the stream without finishing");
    } catch (error) {
      if (!persisted && (content.length > 0 || thinking.length > 0)) {
        await this.savePartial(plan.conversationId, content, thinking);
      }
      throw error;
    }
  }

  /** Asks Ollama what is loaded. If that fails, assume a load so the UI stays patient. */
  private settingsFor(
    model: string,
    override?: ModelSettingsOverride,
  ): Promise<ResolvedModelSettings> {
    if (this.resolveSettings !== undefined) {
      return this.resolveSettings(model, override);
    }
    return Promise.resolve({
      numCtx: this.numCtx,
      think: override?.think ?? false,
      numPredict: undefined,
    });
  }

  private async modelNeedsLoad(model: string): Promise<boolean> {
    try {
      const running = await this.backend.listRunning();
      return !running.some((entry) => entry.name === model || entry.name === `${model}:latest`);
    } catch {
      return true;
    }
  }

  /** Returns undefined when the conversation no longer exists (it was deleted mid-reply). */
  private async saveAssistant(
    conversationId: string,
    content: string,
    thinking: string,
    metrics: InferenceMetrics | null,
  ): Promise<Message | undefined> {
    try {
      return await this.messages.create({
        conversationId,
        role: "assistant",
        content,
        thinking: thinking.length > 0 ? thinking : null,
        metrics,
      });
    } catch (error) {
      if ((await this.conversations.getById(conversationId)) === null) {
        return undefined;
      }
      throw error;
    }
  }

  /** An assistant message without metrics marks a reply that did not finish. */
  private async savePartial(
    conversationId: string,
    content: string,
    thinking: string,
  ): Promise<void> {
    try {
      await this.saveAssistant(conversationId, content, thinking, null);
    } catch {
      // Keep the original error rather than hiding it behind a failed save.
    }
  }
}
