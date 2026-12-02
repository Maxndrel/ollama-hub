import { afterEach, describe, expect, it, vi } from "vitest";
import { RequestAbortedError, type ApprovalRequest } from "@hub/core";
import { ApprovalBroker } from "./approval-broker.js";

function request(runId: string, signal: AbortSignal): ApprovalRequest {
  return { runId, name: "write_note", arguments: {}, signal };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("ApprovalBroker", () => {
  it("resolves with approval and stops waiting", async () => {
    const broker = new ApprovalBroker({ timeoutMs: 1000 });
    const pending = broker.handler(request("r1", new AbortController().signal));
    expect(broker.has("r1")).toBe(true);
    expect(broker.decide("r1", true)).toBe(true);
    await expect(pending).resolves.toEqual({ approved: true });
    expect(broker.has("r1")).toBe(false);
  });

  it("resolves with a denial and a reason", async () => {
    const broker = new ApprovalBroker({ timeoutMs: 1000 });
    const pending = broker.handler(request("r1", new AbortController().signal));
    broker.decide("r1", false);
    await expect(pending).resolves.toEqual({ approved: false, reason: "Denied by the user." });
  });

  it("counts silence as a denial after the timeout", async () => {
    vi.useFakeTimers();
    const broker = new ApprovalBroker({ timeoutMs: 120_000 });
    const pending = broker.handler(request("r1", new AbortController().signal));
    vi.advanceTimersByTime(120_000);
    await expect(pending).resolves.toEqual({
      approved: false,
      reason: "No answer within 120 seconds.",
    });
    expect(broker.has("r1")).toBe(false);
  });

  it("rejects when the run is cancelled while waiting", async () => {
    const broker = new ApprovalBroker({ timeoutMs: 1000 });
    const controller = new AbortController();
    const pending = broker.handler(request("r1", controller.signal));
    controller.abort();
    await expect(pending).rejects.toBeInstanceOf(RequestAbortedError);
    expect(broker.has("r1")).toBe(false);
  });

  it("reports false when nothing is waiting", () => {
    const broker = new ApprovalBroker({ timeoutMs: 1000 });
    expect(broker.decide("nope", true)).toBe(false);
  });
});
