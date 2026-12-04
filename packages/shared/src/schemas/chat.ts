import { z } from "zod";
import { entityIdSchema } from "./common.js";

/** Roughly 5k tokens. Anything longer cannot fit a 4096-token window anyway. */
export const MAX_CHAT_MESSAGE_CHARS = 16_000;

export const sendMessageRequestSchema = z.object({
  /** Omit to start a new conversation. */
  conversationId: entityIdSchema.optional(),
  message: z.string().trim().min(1).max(MAX_CHAT_MESSAGE_CHARS),
  /** Starts a new conversation on this model. On an existing one, switches it to this model. */
  model: z.string().min(1).max(200).optional(),
  /** Defaults to off: small models burn a lot of time "thinking" on a modest GPU. */
  think: z.boolean().optional(),
  /** Used when starting a new conversation. */
  systemPrompt: z.string().max(4000).optional(),
});
export type SendMessageRequest = z.infer<typeof sendMessageRequestSchema>;

export const streamMetricsSchema = z.object({
  promptTokens: z.number().int().nonnegative(),
  completionTokens: z.number().int().nonnegative(),
  durationMs: z.number().int().nonnegative(),
  loadDurationMs: z.number().int().nonnegative(),
  tokensPerSecond: z.number().nonnegative(),
});
export type StreamMetrics = z.infer<typeof streamMetricsSchema>;

/** Events sent over the chat stream, in roughly this order. */
export const chatStreamEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("conversation"),
    conversationId: entityIdSchema,
    userMessageId: entityIdSchema,
    title: z.string(),
    created: z.boolean(),
  }),
  z.object({
    type: z.literal("queued"),
    jobId: z.string().min(1),
    position: z.number().int().positive(),
  }),
  z.object({
    type: z.literal("started"),
    jobId: z.string().min(1),
    /** True when a different model is probably loaded, so expect a slow first token. */
    expectModelLoad: z.boolean(),
  }),
  z.object({ type: z.literal("thinking"), delta: z.string() }),
  z.object({ type: z.literal("content"), delta: z.string() }),
  z.object({
    type: z.literal("done"),
    messageId: entityIdSchema,
    doneReason: z.string(),
    metrics: streamMetricsSchema,
  }),
  z.object({
    type: z.literal("error"),
    code: z.string(),
    message: z.string(),
    retryable: z.boolean(),
  }),
]);
export type ChatStreamEvent = z.infer<typeof chatStreamEventSchema>;
