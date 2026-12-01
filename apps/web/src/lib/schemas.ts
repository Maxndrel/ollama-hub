import { z } from "zod";

export const healthSchema = z.object({
  status: z.string(),
  version: z.string(),
});

export const queueSchema = z.object({
  queued: z.number(),
  running: z.number(),
  concurrency: z.number(),
  maxQueued: z.number(),
});

export type Health = z.infer<typeof healthSchema>;
export type QueueState = z.infer<typeof queueSchema>;
