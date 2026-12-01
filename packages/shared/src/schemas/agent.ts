import { z } from "zod";
import { entityIdSchema, jsonValueSchema, timestampMsSchema } from "./common.js";

export const agentSchema = z.object({
  id: entityIdSchema,
  userId: entityIdSchema,
  name: z.string().min(1),
  slug: z.string().min(1),
  currentVersionId: entityIdSchema.nullable(),
  createdAt: timestampMsSchema,
});
export type Agent = z.infer<typeof agentSchema>;

export const agentParamsSchema = z
  .object({
    temperature: z.number().min(0).max(2).optional(),
    numCtx: z.number().int().positive().optional(),
    topP: z.number().min(0).max(1).optional(),
    topK: z.number().int().positive().optional(),
    repeatPenalty: z.number().positive().optional(),
    seed: z.number().int().optional(),
  })
  .catchall(jsonValueSchema);
export type AgentParams = z.infer<typeof agentParamsSchema>;

export const agentVersionSchema = z.object({
  id: entityIdSchema,
  agentId: entityIdSchema,
  version: z.number().int().positive(),
  model: z.string().min(1),
  systemPrompt: z.string(),
  params: agentParamsSchema,
  tools: z.array(z.string().min(1)),
  maxSteps: z.number().int().positive(),
  createdAt: timestampMsSchema,
});
export type AgentVersion = z.infer<typeof agentVersionSchema>;
