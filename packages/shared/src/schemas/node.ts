import { z } from "zod";
import { entityIdSchema, localhostUrlSchema, timestampMsSchema } from "./common.js";

export const nodeBackendTypeSchema = z.literal("ollama");
export type NodeBackendType = z.infer<typeof nodeBackendTypeSchema>;

export const nodeCapacitySchema = z.object({
  vramMb: z.number().int().positive(),
  maxContext: z.number().int().positive(),
  maxParallel: z.number().int().positive(),
});
export type NodeCapacity = z.infer<typeof nodeCapacitySchema>;

export const nodeSchema = z.object({
  id: entityIdSchema,
  name: z.string().min(1),
  baseUrl: localhostUrlSchema,
  backendType: nodeBackendTypeSchema,
  capacity: nodeCapacitySchema,
  enabled: z.boolean(),
  createdAt: timestampMsSchema,
});
export type Node = z.infer<typeof nodeSchema>;

export const createNodeInputSchema = z.object({
  name: z.string().min(1),
  baseUrl: localhostUrlSchema,
  backendType: nodeBackendTypeSchema.default("ollama"),
  capacity: nodeCapacitySchema,
  enabled: z.boolean().default(true),
});
export type CreateNodeInput = z.input<typeof createNodeInputSchema>;

export const updateNodeInputSchema = z.object({
  name: z.string().min(1).optional(),
  baseUrl: localhostUrlSchema.optional(),
  capacity: nodeCapacitySchema.optional(),
  enabled: z.boolean().optional(),
});
export type UpdateNodeInput = z.infer<typeof updateNodeInputSchema>;
