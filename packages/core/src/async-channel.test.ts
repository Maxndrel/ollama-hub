import { describe, expect, it } from "vitest";
import { AsyncChannel } from "./async-channel.js";

describe("AsyncChannel", () => {
  it("delivers values pushed before and after the consumer starts waiting", async () => {
    const channel = new AsyncChannel<number>();
    channel.push(1);
    const iterator = channel[Symbol.asyncIterator]();

    expect(await iterator.next()).toEqual({ value: 1, done: false });
    const pending = iterator.next();
    channel.push(2);
    expect(await pending).toEqual({ value: 2, done: false });
  });

  it("delivers buffered values after close, then ends", async () => {
    const channel = new AsyncChannel<number>();
    channel.push(1);
    channel.push(2);
    channel.close();

    const seen: number[] = [];
    for await (const value of channel) {
      seen.push(value);
    }
    expect(seen).toEqual([1, 2]);
  });

  it("ends a waiting consumer when closed, and ignores later pushes", async () => {
    const channel = new AsyncChannel<number>();
    const iterator = channel[Symbol.asyncIterator]();
    const pending = iterator.next();
    channel.close();
    expect(await pending).toEqual({ value: undefined, done: true });

    channel.push(5);
    expect(await iterator.next()).toEqual({ value: undefined, done: true });
  });

  it("calls onAbandon once when the consumer stops early", async () => {
    let abandoned = 0;
    const channel = new AsyncChannel<number>(() => {
      abandoned += 1;
    });
    channel.push(1);
    channel.push(2);

    for await (const value of channel) {
      expect(value).toBe(1);
      break;
    }
    expect(abandoned).toBe(1);
  });

  it("does not call onAbandon after a normal end or when already closed", async () => {
    let abandoned = 0;
    const onAbandon = (): void => {
      abandoned += 1;
    };

    const finished = new AsyncChannel<number>(onAbandon);
    finished.push(1);
    finished.close();
    const finishedValues: number[] = [];
    for await (const value of finished) {
      finishedValues.push(value);
    }

    const closedEarly = new AsyncChannel<number>(onAbandon);
    closedEarly.push(1);
    closedEarly.push(2);
    closedEarly.close();
    const earlyValues: number[] = [];
    for await (const value of closedEarly) {
      earlyValues.push(value);
      break;
    }

    expect(finishedValues).toEqual([1]);
    expect(earlyValues).toEqual([1]);
    expect(abandoned).toBe(0);
  });
});
