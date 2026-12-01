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
