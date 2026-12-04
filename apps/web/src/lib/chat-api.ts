import { z } from "zod";
import { ApiError, apiDelete, apiGet, apiJson, authHeaders, rawFetch } from "./api";
import { createSseParser } from "./sse";

const conversationSchema = z.object({ id: z.string(), title: z.string() }).loose();
const conversationListSchema = z.array(conversationSchema);
const messageSchema = z
  .object({ role: z.string(), content: z.string(), metrics: z.unknown().optional() })
  .loose();
const conversationDetailSchema = z.object({
  conversation: conversationSchema,
  messages: z.array(messageSchema),
});
const streamEventSchema = z.object({ type: z.string() }).loose();

export type Conversation = z.infer<typeof conversationSchema>;
export type StoredMessage = z.infer<typeof messageSchema>;
export type ConversationDetail = z.infer<typeof conversationDetailSchema>;
export type StreamEvent = z.infer<typeof streamEventSchema>;

export function listConversations(): Promise<Conversation[]> {
  return apiGet("/api/conversations", conversationListSchema);
}

export function getConversation(id: string): Promise<ConversationDetail> {
  return apiGet(`/api/conversations/${id}`, conversationDetailSchema);
}

export function renameConversation(id: string, title: string): Promise<Conversation> {
  return apiJson("PATCH", `/api/conversations/${id}`, { title }, conversationSchema);
}

export function deleteConversation(id: string): Promise<void> {
  return apiDelete(`/api/conversations/${id}`);
}

export interface StreamChatParams {
  readonly message: string;
  readonly conversationId: string | null;
  /** On an existing conversation, switches it to this model. */
  readonly model?: string | undefined;
  /** Send true to turn thinking on. Leave out to use the model's default. */
  readonly think?: boolean | undefined;
  readonly signal: AbortSignal;
  readonly onResponse: (conversationId: string | null) => void;
  readonly onEvent: (event: StreamEvent) => void;
}

/** POST /api/chat and read the SSE reply. Aborting the signal cancels the job server-side. */
export async function streamChat(params: StreamChatParams): Promise<void> {
  const body: Record<string, string | boolean> = { message: params.message };
  if (params.conversationId !== null) {
    body["conversationId"] = params.conversationId;
  }
  if (params.model !== undefined) {
    body["model"] = params.model;
  }
  if (params.think !== undefined) {
    body["think"] = params.think;
  }

  const response = await rawFetch("/api/chat", {
    method: "POST",
    headers: authHeaders(true),
    body: JSON.stringify(body),
    signal: params.signal,
  });
  params.onResponse(response.headers.get("x-conversation-id"));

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
      const parsed = streamEventSchema.safeParse(json);
      if (parsed.success) {
        params.onEvent(parsed.data);
      }
    }
  }
}
