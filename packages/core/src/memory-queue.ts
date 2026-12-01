import { randomUUID } from "node:crypto";
import {
  JobCancelledError,
  JobTimeoutError,
  QueueClosedError,
  QueueFullError,
} from "./queue-errors.js";
import {
  JobPriority,
  type JobContext,
  type JobHandle,
  type JobQueue,
  type JobQueueOptions,
  type JobSnapshot,
  type JobSpec,
  type JobState,
  type QueueStats,
} from "./queue.js";

const DEFAULT_TIMEOUT_MS = 300_000;
const MS_PER_MINUTE = 60_000;

type TerminalState = "succeeded" | "failed" | "cancelled";
type Outcome =
  { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: Error };
type Listener = (snapshot: JobSnapshot) => void;
type Timer = ReturnType<typeof setTimeout>;

interface Job {
  readonly id: string;
  readonly seq: number;
  readonly model: string;
  readonly label: string | undefined;
  readonly priority: number;
  readonly timeoutMs: number | undefined;
  readonly enqueuedAt: number;
  readonly run: (context: JobContext) => Promise<unknown>;
  readonly result: Promise<unknown>;
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
  readonly listeners: Set<Listener>;
  state: JobState;
  position: number | undefined;
  startedAt: number | undefined;
  finishedAt: number | undefined;
  error: string | undefined;
  controller: AbortController | undefined;
  interruption: JobCancelledError | JobTimeoutError | undefined;
  timeoutTimer: Timer | undefined;
  graceTimer: Timer | undefined;
}

const noop = (): void => undefined;

function toError(value: unknown): Error {
  if (value instanceof Error) {
    return value;
  }
  return new Error(typeof value === "string" ? value : "The job failed with a non-Error value");
}

function isTerminal(state: JobState): boolean {
  return state === "succeeded" || state === "failed" || state === "cancelled";
}

function requireInteger(name: string, value: number, min: number): number {
  if (!Number.isInteger(value) || value < min) {
    throw new RangeError(`${name} must be an integer >= ${String(min)}`);
  }
  return value;
}

function requireNumber(name: string, value: number, min: number): number {
  if (!Number.isFinite(value) || value < min) {
    throw new RangeError(`${name} must be a number >= ${String(min)}`);
  }
  return value;
}

/**
 * Single-process queue. Scheduling score = priority
 *   + affinityBonus when the job's model matches the last started job's model
 *   + agingPerMinute for every minute spent waiting.
 * Ties go to the job that arrived first. A run that ignores its abort signal is
 * abandoned after cancelGraceMs so it cannot hold a lane forever.
 */
export class InMemoryJobQueue implements JobQueue {
  private readonly concurrency: number;
  private readonly maxQueued: number;
  private readonly affinityBonus: number;
  private readonly agingPerMinute: number;
  private readonly defaultTimeoutMs: number | null;
  private readonly cancelGraceMs: number;
  private readonly historyLimit: number;
  private readonly now: () => number;

  private readonly queue: Job[] = [];
  private readonly running = new Set<Job>();
  private readonly active = new Map<string, Job>();
  private readonly finished = new Map<string, JobSnapshot>();
  private loadedModel: string | undefined;
  private sequence = 0;
  private closed = false;

  public constructor(options: JobQueueOptions = {}) {
    this.concurrency = requireInteger("concurrency", options.concurrency ?? 1, 1);
    this.maxQueued = requireInteger("maxQueued", options.maxQueued ?? 32, 0);
    this.affinityBonus = requireNumber("affinityBonus", options.affinityBonus ?? 20, 0);
    this.agingPerMinute = requireNumber("agingPerMinute", options.agingPerMinute ?? 5, 0);
    this.cancelGraceMs = requireInteger("cancelGraceMs", options.cancelGraceMs ?? 5000, 0);
    this.historyLimit = requireInteger("historyLimit", options.historyLimit ?? 100, 0);
    const timeout =
      options.defaultTimeoutMs === undefined ? DEFAULT_TIMEOUT_MS : options.defaultTimeoutMs;
    this.defaultTimeoutMs =
      timeout === null ? null : requireInteger("defaultTimeoutMs", timeout, 1);
    this.now = options.now ?? ((): number => Date.now());
  }

  public enqueue<T>(spec: JobSpec<T>): JobHandle<T> {
    if (this.closed) {
      throw new QueueClosedError();
    }
    if (this.running.size >= this.concurrency && this.queue.length >= this.maxQueued) {
      throw new QueueFullError(this.maxQueued);
    }
    if (spec.model.length === 0) {
      throw new RangeError("model must not be empty");
    }
    const priority = spec.priority ?? JobPriority.normal;
    if (!Number.isFinite(priority)) {
      throw new RangeError("priority must be a finite number");
    }
    const requestedTimeout = spec.timeoutMs === undefined ? this.defaultTimeoutMs : spec.timeoutMs;
    const timeoutMs =
      requestedTimeout === null ? undefined : requireInteger("timeoutMs", requestedTimeout, 1);

    let resolveResult: (value: unknown) => void = noop;
    let rejectResult: (error: Error) => void = noop;
    const result = new Promise<T>((resolve, reject) => {
      resolveResult = (value) => {
        resolve(value as T);
      };
      rejectResult = (error) => {
        reject(error);
      };
    });
    // Callers that never read `result` must not trigger an unhandled rejection.
    result.catch(noop);

    this.sequence += 1;
    const job: Job = {
      id: randomUUID(),
      seq: this.sequence,
      model: spec.model,
      label: spec.label,
      priority,
      timeoutMs,
      enqueuedAt: this.now(),
      run: spec.run,
      result,
      resolve: resolveResult,
      reject: rejectResult,
      listeners: new Set<Listener>(),
      state: "queued",
      position: undefined,
      startedAt: undefined,
      finishedAt: undefined,
      error: undefined,
      controller: undefined,
      interruption: undefined,
      timeoutTimer: undefined,
      graceTimer: undefined,
    };
    this.active.set(job.id, job);
    this.queue.push(job);
    this.pump();

    return {
      id: job.id,
      result,
      snapshot: () => this.snapshot(job),
      subscribe: (listener) => this.subscribe(job, listener),
      cancel: (reason) => this.cancel(job.id, reason),
    };
  }

  public get(id: string): JobSnapshot | undefined {
    const job = this.active.get(id);
    return job === undefined ? this.finished.get(id) : this.snapshot(job);
  }

  public list(): readonly JobSnapshot[] {
    const running = [...this.running].map((job) => this.snapshot(job));
    const queued = this.rank().map((job) => this.snapshot(job));
    return [...running, ...queued];
  }

  public stats(): QueueStats {
    return {
      queued: this.queue.length,
      running: this.running.size,
      concurrency: this.concurrency,
      maxQueued: this.maxQueued,
      loadedModel: this.loadedModel,
    };
  }

  public cancel(id: string, reason = "Cancelled"): boolean {
    const job = this.active.get(id);
    if (job === undefined) {
      return false;
    }
    if (job.state === "queued") {
      this.finalize(job, "cancelled", {
        ok: false,
        error: new JobCancelledError(job.id, reason),
      });
      return true;
    }
    if (job.state === "running" && job.interruption === undefined) {
      this.interrupt(job, new JobCancelledError(job.id, reason));
      return true;
    }
    return false;
  }

  public async close(): Promise<void> {
    this.closed = true;
    for (const job of [...this.queue]) {
      this.cancel(job.id, "The queue is closing");
    }
    const stopping: Promise<void>[] = [];
    for (const job of [...this.running]) {
      stopping.push(job.result.then(noop, noop));
      this.interrupt(job, new JobCancelledError(job.id, "The queue is closing"));
    }
    await Promise.all(stopping);
  }

  private subscribe(job: Job, listener: Listener): () => void {
    if (isTerminal(job.state)) {
      listener(this.snapshot(job));
      return noop;
    }
    job.listeners.add(listener);
    return () => {
      job.listeners.delete(listener);
    };
  }

  private snapshot(job: Job): JobSnapshot {
    return {
      id: job.id,
      model: job.model,
      label: job.label,
      priority: job.priority,
      state: job.state,
      position: job.position,
      enqueuedAt: job.enqueuedAt,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
      error: job.error,
    };
  }

  private emit(job: Job): void {
    if (job.listeners.size === 0) {
      return;
    }
    const snapshot = this.snapshot(job);
    for (const listener of [...job.listeners]) {
      try {
        listener(snapshot);
      } catch {
        // A faulty subscriber must never break scheduling.
      }
    }
  }

  /** Queued jobs in the order they would start right now. */
  private rank(): Job[] {
    const now = this.now();
    const score = (job: Job): number => {
      const affinity = job.model === this.loadedModel ? this.affinityBonus : 0;
      const aging = ((now - job.enqueuedAt) / MS_PER_MINUTE) * this.agingPerMinute;
      return job.priority + affinity + aging;
    };
    return [...this.queue].sort((a, b) => {
      const difference = score(b) - score(a);
      return difference !== 0 ? difference : a.seq - b.seq;
    });
  }

  private pump(): void {
    while (!this.closed && this.running.size < this.concurrency) {
      const next = this.rank().at(0);
      if (next === undefined) {
        break;
      }
      this.start(next);
    }
    this.refreshPositions();
  }

  private refreshPositions(): void {
    this.rank().forEach((job, index) => {
      const position = index + 1;
      if (job.position !== position) {
        job.position = position;
        this.emit(job);
      }
    });
  }

  private start(job: Job): void {
    const index = this.queue.indexOf(job);
    this.queue.splice(index, 1);
    const controller = new AbortController();
    job.controller = controller;
    job.state = "running";
    job.position = undefined;
    job.startedAt = this.now();
    this.loadedModel = job.model;
    this.running.add(job);
    this.emit(job);
    void this.execute(job, controller);
  }

  private async execute(job: Job, controller: AbortController): Promise<void> {
    if (job.timeoutMs !== undefined) {
      const timeoutMs = job.timeoutMs;
      job.timeoutTimer = setTimeout(() => {
        this.interrupt(job, new JobTimeoutError(job.id, timeoutMs));
      }, timeoutMs);
    }
    try {
      const value = await job.run({ jobId: job.id, signal: controller.signal });
      if (job.interruption === undefined) {
        this.finalize(job, "succeeded", { ok: true, value });
      } else {
        this.finalizeInterrupted(job);
      }
    } catch (error) {
      if (job.interruption === undefined) {
        this.finalize(job, "failed", { ok: false, error: toError(error) });
      } else {
        this.finalizeInterrupted(job);
      }
    }
  }

  /** Asks a running job to stop and starts the grace countdown. */
  private interrupt(job: Job, error: JobCancelledError | JobTimeoutError): void {
    if (job.state !== "running" || job.interruption !== undefined) {
      return;
    }
    job.interruption = error;
    job.controller?.abort(error);
    job.graceTimer = setTimeout(() => {
      this.finalizeInterrupted(job);
    }, this.cancelGraceMs);
  }

  private finalizeInterrupted(job: Job): void {
    const error = job.interruption;
    if (error === undefined) {
      return;
    }
    const state: TerminalState = error.kind === "job_timeout" ? "failed" : "cancelled";
    this.finalize(job, state, { ok: false, error });
  }

  /** Idempotent: the first outcome wins, later ones are ignored. */
  private finalize(job: Job, state: TerminalState, outcome: Outcome): void {
    if (isTerminal(job.state)) {
      return;
    }
    if (job.timeoutTimer !== undefined) {
      clearTimeout(job.timeoutTimer);
      job.timeoutTimer = undefined;
    }
    if (job.graceTimer !== undefined) {
      clearTimeout(job.graceTimer);
      job.graceTimer = undefined;
    }
    const index = this.queue.indexOf(job);
    if (index !== -1) {
      this.queue.splice(index, 1);
    }
    this.running.delete(job);
    this.active.delete(job.id);

    job.state = state;
    job.position = undefined;
    job.finishedAt = this.now();
    job.error = outcome.ok ? undefined : outcome.error.message;

    this.finished.set(job.id, this.snapshot(job));
    if (this.finished.size > this.historyLimit) {
      const oldest = this.finished.keys().next();
      if (oldest.done !== true) {
        this.finished.delete(oldest.value);
      }
    }

    if (outcome.ok) {
      job.resolve(outcome.value);
    } else {
      job.reject(outcome.error);
    }
    this.emit(job);
    job.listeners.clear();
    this.pump();
  }
}
