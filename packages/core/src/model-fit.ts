export type FitLevel = "gpu" | "partial" | "cpu";

const MIB = 1024 * 1024;
/** Fixed runtime overhead (CUDA context, compute buffers). A rough estimate. */
const BASE_OVERHEAD_BYTES = 256 * MIB;
/** KV-cache cost per context token. Pessimistic average for small models. */
const KV_BYTES_PER_TOKEN = 64 * 1024;

export interface FitInput {
  readonly modelSizeBytes: number;
  readonly numCtx: number;
  /** VRAM used by processes other than Ollama's loaded models (desktop, etc.). */
  readonly gpuTotalBytes: number;
  readonly gpuUsedByOthersBytes: number;
}

export interface FitResult {
  readonly level: FitLevel;
  readonly requiredBytes: number;
  readonly availableBytes: number;
}

export function estimateRequiredBytes(modelSizeBytes: number, numCtx: number): number {
  return modelSizeBytes + BASE_OVERHEAD_BYTES + numCtx * KV_BYTES_PER_TOKEN;
}

/** VRAM that is not held by Ollama's own loaded models, which would be evicted anyway. */
export function usedByOthers(usedBytes: number, ollamaVramBytes: number): number {
  return Math.max(0, usedBytes - ollamaVramBytes);
}

export function assessFit(input: FitInput): FitResult {
  const requiredBytes = estimateRequiredBytes(input.modelSizeBytes, input.numCtx);
  const availableBytes = Math.max(0, input.gpuTotalBytes - input.gpuUsedByOthersBytes);
  let level: FitLevel;
  if (requiredBytes <= availableBytes) {
    level = "gpu";
  } else if (availableBytes >= requiredBytes * 0.5) {
    level = "partial";
  } else {
    level = "cpu";
  }
  return { level, requiredBytes, availableBytes };
}
