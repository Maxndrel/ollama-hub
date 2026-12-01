export class QueueError extends Error {
  public constructor(message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = new.target.name;
  }
}

/** Too many jobs are already waiting. Callers should retry later. */
export class QueueFullError extends QueueError {
  public readonly kind = "queue_full";
  public readonly maxQueued: number;

  public constructor(maxQueued: number) {
    super(`The queue is full (${String(maxQueued)} jobs waiting)`);
    this.maxQueued = maxQueued;
  }
}

/** The queue is shutting down and accepts no new jobs. */
export class QueueClosedError extends QueueError {
  public readonly kind = "queue_closed";

  public constructor() {
    super("The queue is closed");
  }
}

export class JobCancelledError extends QueueError {
  public readonly kind = "job_cancelled";
  public readonly jobId: string;

  public constructor(jobId: string, reason: string) {
    super(reason);
    this.jobId = jobId;
  }
}

export class JobTimeoutError extends QueueError {
  public readonly kind = "job_timeout";
  public readonly jobId: string;
  public readonly timeoutMs: number;

  public constructor(jobId: string, timeoutMs: number) {
    super(`The job exceeded its ${String(timeoutMs)} ms time limit`);
    this.jobId = jobId;
    this.timeoutMs = timeoutMs;
  }
}
