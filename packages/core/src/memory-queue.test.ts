import { afterEach, describe, expect, it, vi } from "vitest";
import { InMemoryJobQueue } from "./memory-queue.js";
import {
  JobCancelledError,
  JobTimeoutError,
  QueueClosedError,
  QueueFullError,
} from "./queue-errors.js";
import { JobPriority, type JobContext, type JobState } from "./queue.js";

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (error: Error) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = (error) => {
      rej(error);
    };
  });
  return { promise, resolve, reject };
}

/** A job that records its start, optionally waits for a gate, then returns its name. */
function gated(name: string, log: string[], gate?: Deferred<undefined>): () => Promise<string> {
  return async () => {
    log.push(name);
    if (gate !== undefined) {
      await gate.promise;
    }
    return name;
  };
}

/** A job that only ends when its signal is aborted. */
function untilAborted(context: JobContext): Promise<never> {
  return new Promise((_resolve, reject) => {
    context.signal.addEventListener(
      "abort",
      () => {
        reject(new Error("aborted by the test"));
      },
      { once: true },
    );
  });
}

describe("InMemoryJobQueue", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("runs a job and resolves its result", async () => {
    const queue = new InMemoryJobQueue();
    const handle = queue.enqueue({ model: "m", run: () => Promise.resolve(42) });

    await expect(handle.result).resolves.toBe(42);
    expect(handle.snapshot().state).toBe("succeeded");
    expect(handle.snapshot().finishedAt).toBeDefined();
    expect(queue.get(handle.id)?.state).toBe("succeeded");
  });

  it("serializes jobs on one lane and reports queue positions", async () => {
    const queue = new InMemoryJobQueue();
    const log: string[] = [];
    const gate = deferred<undefined>();
    const first = queue.enqueue({ model: "m", run: gated("first", log, gate) });
    const second = queue.enqueue({ model: "m", run: gated("second", log) });

    expect(first.snapshot().state).toBe("running");
    expect(second.snapshot()).toMatchObject({ state: "queued", position: 1 });
    expect(log).toEqual(["first"]);

    gate.resolve(undefined);
    await Promise.all([first.result, second.result]);
    expect(log).toEqual(["first", "second"]);
  });

  it("runs interactive jobs before background ones", async () => {
    const queue = new InMemoryJobQueue();
    const log: string[] = [];
    const gate = deferred<undefined>();
    queue.enqueue({ model: "m", run: gated("blocker", log, gate) });
    const background = queue.enqueue({
      model: "m",
      priority: JobPriority.background,
      run: gated("background", log),
    });
    const interactive = queue.enqueue({
      model: "m",
      priority: JobPriority.interactive,
      run: gated("interactive", log),
    });

    expect(interactive.snapshot().position).toBe(1);
    expect(background.snapshot().position).toBe(2);

    gate.resolve(undefined);
    await Promise.all([background.result, interactive.result]);
    expect(log).toEqual(["blocker", "interactive", "background"]);
  });

  it("prefers the loaded model to avoid a slow model swap", async () => {
    const queue = new InMemoryJobQueue();
    const log: string[] = [];
    const gate = deferred<undefined>();
    queue.enqueue({ model: "A", run: gated("blocker-A", log, gate) });
    const other = queue.enqueue({ model: "B", run: gated("job-B", log) });
    const same = queue.enqueue({ model: "A", run: gated("job-A", log) });

    expect(same.snapshot().position).toBe(1);
    expect(other.snapshot().position).toBe(2);

    gate.resolve(undefined);
    await Promise.all([other.result, same.result]);
    expect(log).toEqual(["blocker-A", "job-A", "job-B"]);
  });

  it("lets a long-waiting job overtake affinity so nothing starves", async () => {
    let time = 0;
    const queue = new InMemoryJobQueue({ now: () => time });
    const log: string[] = [];
    const gate = deferred<undefined>();
    const blocker = queue.enqueue({ model: "A", run: gated("blocker-A", log, gate) });
    const old = queue.enqueue({ model: "B", run: gated("old-B", log) });
    time = 10 * 60_000;
    const fresh = queue.enqueue({ model: "A", run: gated("fresh-A", log) });

    gate.resolve(undefined);
    await Promise.all([blocker.result, old.result, fresh.result]);
    expect(log).toEqual(["blocker-A", "old-B", "fresh-A"]);
  });

  it("runs several jobs at once when concurrency allows", async () => {
    const queue = new InMemoryJobQueue({ concurrency: 2 });
    const log: string[] = [];
    const gateA = deferred<undefined>();
    const gateB = deferred<undefined>();
    const a = queue.enqueue({ model: "m", run: gated("a", log, gateA) });
    const b = queue.enqueue({ model: "m", run: gated("b", log, gateB) });
    const c = queue.enqueue({ model: "m", run: gated("c", log) });

    expect(log).toEqual(["a", "b"]);
    expect(c.snapshot().state).toBe("queued");

    gateA.resolve(undefined);
    await c.result;
    gateB.resolve(undefined);
    await Promise.all([a.result, b.result]);
    expect(log).toEqual(["a", "b", "c"]);
  });

  it("cancels a queued job and updates the positions behind it", async () => {
    const queue = new InMemoryJobQueue();
    const log: string[] = [];
    const gate = deferred<undefined>();
    const first = queue.enqueue({ model: "m", run: gated("first", log, gate) });
    const second = queue.enqueue({ model: "m", run: gated("second", log) });
    const third = queue.enqueue({ model: "m", run: gated("third", log) });
    expect(third.snapshot().position).toBe(2);

    expect(second.cancel("changed my mind")).toBe(true);
    await expect(second.result).rejects.toBeInstanceOf(JobCancelledError);
    expect(second.snapshot().state).toBe("cancelled");
    expect(third.snapshot().position).toBe(1);
    expect(second.cancel()).toBe(false);

    gate.resolve(undefined);
    await Promise.all([first.result, third.result]);
    expect(log).toEqual(["first", "third"]);
  });

  it("cancels a running job through its abort signal and starts the next one", async () => {
    const queue = new InMemoryJobQueue();
    const log: string[] = [];
    const signals: AbortSignal[] = [];
    const running = queue.enqueue({
      model: "m",
      run: (context) => {
        signals.push(context.signal);
        return untilAborted(context);
      },
    });
    const next = queue.enqueue({ model: "m", run: gated("next", log) });

    expect(running.cancel("stop")).toBe(true);
    expect(running.cancel("stop again")).toBe(false);
    await expect(running.result).rejects.toBeInstanceOf(JobCancelledError);
    await expect(next.result).resolves.toBe("next");
    expect(signals.at(0)?.aborted).toBe(true);
    expect(running.snapshot().state).toBe("cancelled");
  });

  it("frees the lane when a cancelled job ignores its abort signal", async () => {
    vi.useFakeTimers();
    const queue = new InMemoryJobQueue({ cancelGraceMs: 1000 });
    const log: string[] = [];
    const stuck = queue.enqueue({ model: "m", run: () => new Promise<string>(() => undefined) });
    const next = queue.enqueue({ model: "m", run: gated("next", log) });

    stuck.cancel("stop");
    expect(next.snapshot().state).toBe("queued");

    await vi.advanceTimersByTimeAsync(1000);
    await expect(stuck.result).rejects.toBeInstanceOf(JobCancelledError);
    expect(stuck.snapshot().state).toBe("cancelled");
    await expect(next.result).resolves.toBe("next");
  });

  it("fails a job that exceeds its time limit", async () => {
    vi.useFakeTimers();
    const queue = new InMemoryJobQueue();
    const slow = queue.enqueue({ model: "m", timeoutMs: 500, run: untilAborted });

    await vi.advanceTimersByTimeAsync(500);
    await expect(slow.result).rejects.toBeInstanceOf(JobTimeoutError);
    expect(slow.snapshot().state).toBe("failed");
  });

  it("rejects new jobs when the queue is full", async () => {
    const queue = new InMemoryJobQueue({ maxQueued: 1 });
    const log: string[] = [];
    const gate = deferred<undefined>();
    const first = queue.enqueue({ model: "m", run: gated("first", log, gate) });
    const second = queue.enqueue({ model: "m", run: gated("second", log) });

    expect(() => queue.enqueue({ model: "m", run: gated("third", log) })).toThrow(QueueFullError);

    gate.resolve(undefined);
    await Promise.all([first.result, second.result]);
  });

  it("keeps working after a job fails", async () => {
    const queue = new InMemoryJobQueue();
    const log: string[] = [];
    const failing = queue.enqueue({ model: "m", run: () => Promise.reject(new Error("boom")) });
    const after = queue.enqueue({ model: "m", run: gated("after", log) });

    await expect(failing.result).rejects.toThrow("boom");
    expect(failing.snapshot()).toMatchObject({ state: "failed", error: "boom" });
    await expect(after.result).resolves.toBe("after");
  });

  it("notifies subscribers of state and position changes", async () => {
    const queue = new InMemoryJobQueue();
    const log: string[] = [];
    const gate = deferred<undefined>();
    const first = queue.enqueue({ model: "m", run: gated("first", log, gate) });
    const second = queue.enqueue({ model: "m", run: gated("second", log) });
    const third = queue.enqueue({ model: "m", run: gated("third", log) });

    const secondStates: JobState[] = [];
    second.subscribe((snapshot) => {
      secondStates.push(snapshot.state);
    });
    const thirdSeen: { state: JobState; position: number | undefined }[] = [];
    third.subscribe((snapshot) => {
      thirdSeen.push({ state: snapshot.state, position: snapshot.position });
    });

    expect(third.snapshot().position).toBe(2);
    second.cancel();
    expect(thirdSeen).toEqual([{ state: "queued", position: 1 }]);

    gate.resolve(undefined);
    await Promise.all([first.result, third.result]);
    expect(secondStates).toEqual(["cancelled"]);
    expect(thirdSeen.map((entry) => entry.state)).toEqual(["queued", "running", "succeeded"]);

    const late: JobState[] = [];
    third.subscribe((snapshot) => {
      late.push(snapshot.state);
    });
    expect(late).toEqual(["succeeded"]);
  });

  it("reports stats and lists running jobs before queued ones", async () => {
    const queue = new InMemoryJobQueue();
    const log: string[] = [];
    const gate = deferred<undefined>();
    const first = queue.enqueue({ model: "qwen3:1.7b", run: gated("first", log, gate) });
    const second = queue.enqueue({ model: "llama3.2:1b", run: gated("second", log) });

    expect(queue.stats()).toEqual({
      queued: 1,
      running: 1,
      concurrency: 1,
      maxQueued: 32,
      loadedModel: "qwen3:1.7b",
    });
    expect(queue.list().map((job) => job.state)).toEqual(["running", "queued"]);

    gate.resolve(undefined);
    await Promise.all([first.result, second.result]);
  });

  it("closes: cancels everything and refuses new work", async () => {
    const queue = new InMemoryJobQueue();
    const running = queue.enqueue({ model: "m", run: untilAborted });
    const waiting = queue.enqueue({ model: "m", run: gated("waiting", []) });

    await queue.close();
    await expect(running.result).rejects.toBeInstanceOf(JobCancelledError);
    await expect(waiting.result).rejects.toBeInstanceOf(JobCancelledError);
    expect(() => queue.enqueue({ model: "m", run: () => Promise.resolve(1) })).toThrow(
      QueueClosedError,
    );
  });

  it("validates its options and job input", () => {
    expect(() => new InMemoryJobQueue({ concurrency: 0 })).toThrow(RangeError);
    expect(() => new InMemoryJobQueue({ maxQueued: -1 })).toThrow(RangeError);
    const queue = new InMemoryJobQueue();
    expect(() => queue.enqueue({ model: "", run: () => Promise.resolve(1) })).toThrow(RangeError);
    expect(() =>
      queue.enqueue({ model: "m", priority: Number.NaN, run: () => Promise.resolve(1) }),
    ).toThrow(RangeError);
  });
});
