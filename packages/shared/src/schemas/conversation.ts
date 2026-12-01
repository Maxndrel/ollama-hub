import { z } from "zod";
import { entityIdSchema, timestampMsSchema } from "./common.js";

export const conversationSchema = z.object({
  id: entityIdSchema,
  userId: entityIdSchema,
  title: z.string().min(1),
  model: z.string().min(1),
  agentId: entityIdSchema.nullable(),
  createdAt: timestampMsSchema,
  updatedAt: timestampMsSchema,
});
export type Conversation = z.infer<typeof conversationSchema>;

export const createConversationInputSchema = z.object({
  userId: entityIdSchema,
  title: z.string().min(1),
  model: z.string().min(1),
  agentId: entityIdSchema.nullable().default(null),
});
export type CreateConversationInput = z.input<typeof createConversationInputSchema>;

export const updateConversationInputSchema = z.object({
  title: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
  agentId: entityIdSchema.nullable().optional(),
});
export type UpdateConversationInput = z.infer<typeof updateConversationInputSchema>;
