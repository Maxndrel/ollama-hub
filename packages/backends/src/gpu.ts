import { execFile } from "node:child_process";

export interface GpuInfo {
  readonly name: string;
  readonly totalMib: number;
  readonly usedMib: number;
  readonly freeMib: number;
  /** Undefined when the driver reports "[N/A]". */
  readonly temperatureC?: number | undefined;
}

export const NVIDIA_SMI_ARGS = [
  "--query-gpu=name,memory.total,memory.used,memory.free,temperature.gpu",
  "--format=csv,noheader,nounits",
] as const;

function toNumber(text: string | undefined): number | undefined {
  if (text === undefined) {
    return undefined;
  }
  const value = Number(text.trim());
  return Number.isFinite(value) ? value : undefined;
}

/** Parses the output of `nvidia-smi` run with NVIDIA_SMI_ARGS. Bad lines are skipped. */
export function parseNvidiaSmi(output: string): readonly GpuInfo[] {
  const gpus: GpuInfo[] = [];
  for (const line of output.split("\n")) {
    const parts = line.split(",").map((part) => part.trim());
    const name = parts[0];
    const totalMib = toNumber(parts[1]);
    const usedMib = toNumber(parts[2]);
    const freeMib = toNumber(parts[3]);
    if (name === undefined || name === "") {
      continue;
    }
    if (totalMib === undefined || usedMib === undefined || freeMib === undefined) {
      continue;
    }
    gpus.push({ name, totalMib, usedMib, freeMib, temperatureC: toNumber(parts[4]) });
  }
  return gpus;
}

/** Returns an empty list when nvidia-smi is missing, fails or times out. */
export function readGpus(timeoutMs = 3000): Promise<readonly GpuInfo[]> {
  return new Promise((resolve) => {
    execFile("nvidia-smi", [...NVIDIA_SMI_ARGS], { timeout: timeoutMs }, (error, stdout) => {
      resolve(error === null ? parseNvidiaSmi(stdout) : []);
    });
  });
}
