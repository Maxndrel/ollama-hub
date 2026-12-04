import { z } from "zod";
import { ApiError, apiDelete, apiGet, apiJson, authHeaders, rawFetch } from "./api";
import { createSseParser } from "./sse";

const fitLevelSchema = z.enum(["gpu", "partial", "cpu"]);
const fitSchema = z.object({
  level: fitLevelSchema,
  requiredBytes: z.number(),
  availableBytes: z.number(),
});
const gpuSchema = z.object({
  name: z.string(),
  totalMib: z.number(),
  usedMib: z.number(),
  freeMib: z.number(),
  temperatureC: z.number().nullish(),
});
const modelSchema = z.object({
  name: z.string(),
  sizeBytes: z.number(),
  parameterSize: z.string().nullish(),
  quantization: z.string().nullish(),
  family: z.string().nullish(),
  modifiedAt: z.number(),
  running: z.boolean(),
  sizeVramBytes: z.number().nullable(),
  fit: fitSchema.nullable(),
  settings: z.object({
    numCtx: z.number(),
    thinkDefault: z.boolean(),
    overrides: z.object({
      numCtx: z.number().nullable(),
      thinkDefault: z.boolean().nullable(),
    }),
  }),
  capabilities: z.array(z.string()).nullable(),
  supportsTools: z.boolean().nullable(),
  supportsThinking: z.boolean().nullable(),
});
const modelsResponseSchema = z.object({
  numCtx: z.number(),
  gpu: gpuSchema.nullable(),
  models: z.array(modelSchema),
});
const progressSchema = z.object({
  status: z.string(),
  digest: z.string().optional(),
  completed: z.number().optional(),
  total: z.number().optional(),
});
const pullErrorSchema = z.object({ code: z.string(), message: z.string() });

export type FitLevel = z.infer<typeof fitLevelSchema>;
export type ModelEntry = z.infer<typeof modelSchema>;
export type ModelsResponse = z.infer<typeof modelsResponseSchema>;
export type PullProgress = z.infer<typeof progressSchema>;

export function listModels(): Promise<ModelsResponse> {
  return apiGet("/api/models", modelsResponseSchema);
}

export function deleteModel(name: string): Promise<void> {
  return apiDelete(`/api/models?name=${encodeURIComponent(name)}`);
}

/** A field left out is unchanged. null clears it back to the gateway default. */
export interface ModelSettingsInput {
  readonly numCtx?: number | null;
  readonly thinkDefault?: boolean | null;
}

const savedSettingsSchema = z
  .object({
    model: z.string(),
    numCtx: z.number().nullable(),
    thinkDefault: z.boolean().nullable(),
  })
  .loose();

export function updateModelSettings(name: string, input: ModelSettingsInput) {
  return apiJson(
    "PUT",
    `/api/models/settings?name=${encodeURIComponent(name)}`,
    input,
    savedSettingsSchema,
  );
}

export interface PullParams {
  readonly name: string;
  readonly signal: AbortSignal;
  readonly onProgress: (progress: PullProgress) => void;
}

/** POST /api/models/pull and read the SSE reply. Resolves on "done", throws on "error". */
export async function pullModel(params: PullParams): Promise<void> {
  const response = await rawFetch("/api/models/pull", {
    method: "POST",
    headers: authHeaders(true),
    body: JSON.stringify({ name: params.name }),
    signal: params.signal,
  });
  if (response.body === null) {
    throw new ApiError(0, "empty_stream", "The gateway returned no stream.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const parse = createSseParser();

  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      return;
    }
    for (const message of parse(decoder.decode(value, { stream: true }))) {
      let json: unknown;
      try {
        json = JSON.parse(message.data);
      } catch {
        continue;
      }
      if (message.event === "progress") {
        const parsed = progressSchema.safeParse(json);
        if (parsed.success) {
          params.onProgress(parsed.data);
        }
      } else if (message.event === "error") {
        const parsed = pullErrorSchema.safeParse(json);
        throw new ApiError(
          0,
          parsed.success ? parsed.data.code : "pull_failed",
          parsed.success ? parsed.data.message : "The download failed",
        );
      } else if (message.event === "done") {
        return;
      }
    }
  }
}
