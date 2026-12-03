import { z } from "zod";
import { timestampMsSchema } from "./common.js";

/** Same bounds as the gateway's NUM_CTX. */
export const MIN_NUM_CTX = 512;
export const MAX_NUM_CTX = 131_072;

const numCtxSchema = z.number().int().min(MIN_NUM_CTX).max(MAX_NUM_CTX);

export const modelSettingsSchema = z.object({
  model: z.string().min(1).max(200),
  /** Null means "use the gateway default". */
  numCtx: numCtxSchema.nullable(),
  /** Null means "use the gateway default". */
  thinkDefault: z.boolean().nullable(),
  updatedAt: timestampMsSchema,
});
export type ModelSettings = z.infer<typeof modelSettingsSchema>;

/** A field left out is unchanged. null clears it back to the default. */
export const updateModelSettingsInputSchema = z.object({
  numCtx: numCtxSchema.nullable().optional(),
  thinkDefault: z.boolean().nullable().optional(),
});
export type UpdateModelSettingsInput = z.infer<typeof updateModelSettingsInputSchema>;
