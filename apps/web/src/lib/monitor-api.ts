import { z } from "zod";
import { apiGet } from "./api";

const monitorSchema = z.object({
  gpu: z
    .object({
      name: z.string(),
      totalMib: z.number(),
      usedMib: z.number(),
      freeMib: z.number(),
      temperatureC: z.number().nullish(),
    })
    .nullable(),
  othersUsedMib: z.number().nullable(),
  loaded: z.array(
    z.object({
      name: z.string(),
      sizeBytes: z.number(),
      sizeVramBytes: z.number(),
      gpuPercent: z.number(),
      expiresAt: z.number().nullable(),
    }),
  ),
});

export type Monitor = z.infer<typeof monitorSchema>;

export function getMonitor(): Promise<Monitor> {
  return apiGet("/api/monitor", monitorSchema);
}
