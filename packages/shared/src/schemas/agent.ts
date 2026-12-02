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

/** NUM_CTX is fixed by the gateway (changing it reloads the model), so agents never set it. */
function stripNumCtx(params: AgentParams): AgentParams {
  const copy: AgentParams = { ...params };
  delete copy.numCtx;
  return copy;
}

const agentInputParamsSchema = agentParamsSchema.transform(stripNumCtx);

const agentNameSchema = z.string().trim().min(1).max(80);
const agentModelSchema = z.string().trim().min(1).max(200);
const agentPromptSchema = z.string().max(8000);
const agentToolsInputSchema = z
  .array(z.string().min(1).max(100))
  .max(5)
  .refine((tools) => new Set(tools).size === tools.length, "Tools must be unique");
const agentMaxStepsSchema = z.number().int().min(1).max(20);

export const createAgentInputSchema = z.object({
  userId: entityIdSchema,
  name: agentNameSchema,
  model: agentModelSchema,
  systemPrompt: agentPromptSchema.default(""),
  params: agentInputParamsSchema.default({}),
  tools: agentToolsInputSchema.default([]),
  maxSteps: agentMaxStepsSchema.default(5),
});
export type CreateAgentInput = z.input<typeof createAgentInputSchema>;

export const updateAgentInputSchema = z.object({
  name: agentNameSchema.optional(),
  model: agentModelSchema.optional(),
  systemPrompt: agentPromptSchema.optional(),
  params: agentInputParamsSchema.optional(),
  tools: agentToolsInputSchema.optional(),
  maxSteps: agentMaxStepsSchema.optional(),
});
export type UpdateAgentInput = z.infer<typeof updateAgentInputSchema>;
