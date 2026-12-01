type Result<T> = IteratorResult<T, undefined>;

/**
 * A push-based queue consumed with `for await`. One consumer only.
 * If the consumer stops early (break, throw, return) while the channel is still open,
 * `onAbandon` runs once, so the producer can stop work nobody is listening to.
 */
export class AsyncChannel<T> implements AsyncIterable<T> {
  private readonly buffer: { readonly value: T }[] = [];
  private waiting: ((result: Result<T>) => void) | undefined;
  private closed = false;
  private readonly onAbandon: (() => void) | undefined;

  public constructor(onAbandon?: () => void) {
    this.onAbandon = onAbandon;
  }

  public push(value: T): void {
    if (this.closed) {
      return;
    }
    const waiting = this.waiting;
    if (waiting === undefined) {
      this.buffer.push({ value });
      return;
    }
    this.waiting = undefined;
    waiting({ value, done: false });
  }

  /** No more values will be pushed. Buffered values are still delivered. */
  public close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    const waiting = this.waiting;
    if (waiting !== undefined) {
      this.waiting = undefined;
      waiting({ value: undefined, done: true });
    }
  }

  public [Symbol.asyncIterator](): AsyncIterator<T, undefined> {
    return {
      next: (): Promise<Result<T>> => {
        const entry = this.buffer.shift();
        if (entry !== undefined) {
          return Promise.resolve({ value: entry.value, done: false });
        }
        if (this.closed) {
          return Promise.resolve({ value: undefined, done: true });
        }
        return new Promise<Result<T>>((resolve) => {
          this.waiting = resolve;
        });
      },
      return: (): Promise<Result<T>> => {
        const abandoned = !this.closed;
        this.buffer.length = 0;
        this.close();
        if (abandoned) {
          this.onAbandon?.();
        }
        return Promise.resolve({ value: undefined, done: true });
      },
    };
  }
}
