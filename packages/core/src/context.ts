import type { ChatMessage } from "./backend.js";

/** Deliberately pessimistic: real tokenizers average 3.5 to 4 characters per token in English. */
const CHARS_PER_TOKEN = 3;
/** Role markers and separators cost a few tokens per message. */
const MESSAGE_OVERHEAD_TOKENS = 4;

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

export function estimateMessageTokens(message: ChatMessage): number {
  const toolCallTokens =
    message.toolCalls === undefined || message.toolCalls.length === 0
      ? 0
      : estimateTokens(JSON.stringify(message.toolCalls));
  return MESSAGE_OVERHEAD_TOKENS + estimateTokens(message.content) + toolCallTokens;
}

/** The newest message alone does not fit the context window. */
export class ContextTooLargeError extends Error {
  public readonly kind = "context_too_large";
  public readonly neededTokens: number;
  public readonly budgetTokens: number;

  public constructor(neededTokens: number, budgetTokens: number) {
    super(
      `This message needs about ${String(neededTokens)} tokens, but only ${String(budgetTokens)} fit in the context window`,
    );
    this.name = "ContextTooLargeError";
    this.neededTokens = neededTokens;
    this.budgetTokens = budgetTokens;
  }
}

export interface BuildContextOptions {
  readonly systemPrompt?: string | undefined;
  /** Oldest first. The last entry is the newest message and is always kept. */
  readonly history: readonly ChatMessage[];
  readonly numCtx: number;
  /** Tokens left free for the model's reply. */
  readonly replyReserve: number;
}

export interface BuiltContext {
  /** The system prompt (if any) followed by the messages that fit. */
  readonly messages: readonly ChatMessage[];
  /** How many of the oldest history messages were left out. */
  readonly droppedCount: number;
  readonly estimatedTokens: number;
}

/** Keeps as many recent messages as fit, dropping the oldest first. */
export function buildContext(options: BuildContextOptions): BuiltContext {
  const { history, numCtx, replyReserve } = options;
  if (!Number.isInteger(numCtx) || numCtx < 1) {
    throw new RangeError("numCtx must be a positive integer");
  }
  if (!Number.isInteger(replyReserve) || replyReserve < 0) {
    throw new RangeError("replyReserve must be a non-negative integer");
  }
  const newest = history.at(-1);
  if (newest === undefined) {
    throw new RangeError("history must contain at least one message");
  }

  const system: ChatMessage | undefined =
    options.systemPrompt === undefined || options.systemPrompt.length === 0
      ? undefined
      : { role: "system", content: options.systemPrompt };
  const systemTokens = system === undefined ? 0 : estimateMessageTokens(system);
  const budget = numCtx - replyReserve - systemTokens;

  const newestTokens = estimateMessageTokens(newest);
  if (newestTokens > budget) {
    throw new ContextTooLargeError(newestTokens, Math.max(budget, 0));
  }

  let used = newestTokens;
  let start = history.length - 1;
  while (start > 0) {
    const candidate = history.at(start - 1);
    if (candidate === undefined) {
      break;
    }
    const cost = estimateMessageTokens(candidate);
    if (used + cost > budget) {
      break;
    }
    used += cost;
    start -= 1;
  }

  // If the window was cut, do not begin it with a reply or tool result whose prompt is gone.
  if (start > 0) {
    while (start < history.length - 1) {
      const first = history.at(start);
      if (first === undefined || first.role === "user") {
        break;
      }
      used -= estimateMessageTokens(first);
      start += 1;
    }
  }

  const kept = history.slice(start);
  return {
    messages: system === undefined ? kept : [system, ...kept],
    droppedCount: start,
    estimatedTokens: used + systemTokens,
  };
}
