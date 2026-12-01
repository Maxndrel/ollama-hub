import { z } from "zod";
import {
  entityIdSchema,
  inferenceMetricsSchema,
  jsonObjectSchema,
  timestampMsSchema,
} from "./common.js";

export const messageRoleSchema = z.enum(["system", "user", "assistant", "tool"]);
export type MessageRole = z.infer<typeof messageRoleSchema>;

export const toolCallSchema = z.object({
  id: z.string().min(1).optional(),
  name: z.string().min(1),
  arguments: jsonObjectSchema,
});
export type ToolCall = z.infer<typeof toolCallSchema>;

export const messageSchema = z.object({
  id: entityIdSchema,
  conversationId: entityIdSchema,
  role: messageRoleSchema,
  content: z.string(),
  thinking: z.string().nullable(),
  toolCalls: z.array(toolCallSchema).nullable(),
  toolName: z.string().min(1).nullable(),
  metrics: inferenceMetricsSchema.nullable(),
  createdAt: timestampMsSchema,
});
export type Message = z.infer<typeof messageSchema>;

export const createMessageInputSchema = z.object({
  conversationId: entityIdSchema,
  role: messageRoleSchema,
  content: z.string(),
  thinking: z.string().nullable().default(null),
  toolCalls: z.array(toolCallSchema).nullable().default(null),
  toolName: z.string().min(1).nullable().default(null),
  metrics: inferenceMetricsSchema.nullable().default(null),
});
export type CreateMessageInput = z.input<typeof createMessageInputSchema>;

export const updateMessageInputSchema = z.object({
  content: z.string().optional(),
  thinking: z.string().nullable().optional(),
  toolCalls: z.array(toolCallSchema).nullable().optional(),
  toolName: z.string().min(1).nullable().optional(),
  metrics: inferenceMetricsSchema.nullable().optional(),
});
export type UpdateMessageInput = z.infer<typeof updateMessageInputSchema>;
