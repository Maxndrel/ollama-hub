/** Higher runs sooner. Pick a tier; the scheduler adds affinity and aging on top. */
export const JobPriority = { interactive: 100, normal: 50, background: 10 } as const;

export type JobState = "queued" | "running" | "succeeded" | "failed" | "cancelled";

export interface JobContext {
  readonly jobId: string;
  /** Aborted on cancel, timeout or shutdown. Long-running work must honor it. */
  readonly signal: AbortSignal;
}

export interface JobSpec<T> {
  /** The model this job needs. Used for affinity: avoiding slow model swaps. */
  readonly model: string;
  readonly run: (context: JobContext) => Promise<T>;
  readonly priority?: number | undefined;
  /** Running time limit in ms (queue wait is not counted). null disables it. */
  readonly timeoutMs?: number | null | undefined;
  readonly label?: string | undefined;
}

export interface JobSnapshot {
  readonly id: string;
  readonly model: string;
  readonly label?: string | undefined;
  readonly priority: number;
  readonly state: JobState;
  /** 1-based place in line while queued: the order jobs would start if a lane freed now. */
  readonly position?: number | undefined;
  readonly enqueuedAt: number;
  readonly startedAt?: number | undefined;
  readonly finishedAt?: number | undefined;
  readonly error?: string | undefined;
}

export interface JobHandle<T> {
  readonly id: string;
  /** Settles when the job finishes. Rejects on failure, cancellation or timeout. */
  readonly result: Promise<T>;
  snapshot(): JobSnapshot;
  /** Called on every state or position change. If the job already finished, called once at once. */
  subscribe(listener: (snapshot: JobSnapshot) => void): () => void;
  /** Returns true if a cancellation was started. */
  cancel(reason?: string): boolean;
}

export interface QueueStats {
  readonly queued: number;
  readonly running: number;
  readonly concurrency: number;
  readonly maxQueued: number;
  /** Model of the most recently started job (what the server most likely has loaded). */
  readonly loadedModel: string | undefined;
}

export interface JobQueueOptions {
  /** Jobs that may run at once. Default 1 (one inference lane). */
  readonly concurrency?: number | undefined;
  /** Jobs allowed to wait. Default 32. */
  readonly maxQueued?: number | undefined;
  /** Score bonus for jobs using the already-loaded model. Default 20. */
  readonly affinityBonus?: number | undefined;
  /** Score gained per minute of waiting, so nothing starves. Default 5. */
  readonly agingPerMinute?: number | undefined;
  /** Default running time limit in ms; null for none. Default 300000. */
  readonly defaultTimeoutMs?: number | null | undefined;
  /** How long a cancelled or timed-out job may ignore its signal before its lane is freed. Default 5000. */
  readonly cancelGraceMs?: number | undefined;
  /** Finished jobs kept for lookup. Default 100. */
  readonly historyLimit?: number | undefined;
  /** Injectable clock for tests. */
  readonly now?: (() => number) | undefined;
}

export interface JobQueue {
  /** Throws QueueFullError or QueueClosedError instead of accepting the job. */
  enqueue<T>(spec: JobSpec<T>): JobHandle<T>;
  get(id: string): JobSnapshot | undefined;
  /** Running jobs first, then queued jobs in the order they would start. */
  list(): readonly JobSnapshot[];
  stats(): QueueStats;
  cancel(id: string, reason?: string): boolean;
  /** Stops accepting jobs, cancels everything, and resolves once running jobs have stopped. */
  close(): Promise<void>;
}
