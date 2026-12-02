import { z } from "zod";
import {
  entityIdSchema,
  inferenceMetricsSchema,
  jsonValueSchema,
  timestampMsSchema,
} from "./common.js";

export const runStatusSchema = z.enum([
  "queued",
  "running",
  "waiting_approval",
  "succeeded",
  "failed",
  "cancelled",
]);
export type RunStatus = z.infer<typeof runStatusSchema>;

export const runSchema = z.object({
  id: entityIdSchema,
  agentVersionId: entityIdSchema,
  conversationId: entityIdSchema.nullable(),
  nodeId: entityIdSchema.nullable(),
  status: runStatusSchema,
  priority: z.number().int(),
  input: z.string(),
  output: z.string().nullable(),
  error: z.string().nullable(),
  metrics: inferenceMetricsSchema.nullable(),
  createdAt: timestampMsSchema,
  startedAt: timestampMsSchema.nullable(),
  finishedAt: timestampMsSchema.nullable(),
});
export type Run = z.infer<typeof runSchema>;

export const runStepTypeSchema = z.enum(["model", "tool_call", "tool_result", "approval"]);
export type RunStepType = z.infer<typeof runStepTypeSchema>;

export const runStepSchema = z.object({
  id: entityIdSchema,
  runId: entityIdSchema,
  idx: z.number().int().nonnegative(),
  type: runStepTypeSchema,
  payload: jsonValueSchema,
  durationMs: z.number().int().nonnegative().nullable(),
  createdAt: timestampMsSchema,
});
export type RunStep = z.infer<typeof runStepSchema>;

export const createRunInputSchema = z.object({
  agentVersionId: entityIdSchema,
  input: z.string().min(1).max(16000),
  priority: z.number().int().min(0).max(1000).default(50),
});
export type CreateRunInput = z.input<typeof createRunInputSchema>;

export const updateRunInputSchema = z.object({
  status: runStatusSchema.optional(),
  nodeId: entityIdSchema.nullable().optional(),
  output: z.string().nullable().optional(),
  error: z.string().nullable().optional(),
  metrics: inferenceMetricsSchema.nullable().optional(),
  startedAt: timestampMsSchema.nullable().optional(),
  finishedAt: timestampMsSchema.nullable().optional(),
});
export type UpdateRunInput = z.infer<typeof updateRunInputSchema>;

export const createRunStepInputSchema = z.object({
  runId: entityIdSchema,
  type: runStepTypeSchema,
  payload: jsonValueSchema,
  durationMs: z.number().int().nonnegative().nullable().default(null),
});
export type CreateRunStepInput = z.input<typeof createRunStepInputSchema>;
