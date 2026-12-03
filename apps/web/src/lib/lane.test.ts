import { describe, expect, it } from "vitest";
import { describeLane } from "./lane";

const idle = { running: 0, queued: 0, model: undefined } as const;

describe("describeLane", () => {
  it("reports an unreachable gateway as down", () => {
    const lane = describeLane({ ...idle, gateway: "unreachable" });
    expect(lane.tone).toBe("down");
    expect(lane.label).toContain("Gateway unreachable");
  });

  it("reports a degraded gateway as a warning", () => {
    expect(describeLane({ ...idle, gateway: "degraded" }).tone).toBe("warn");
  });

  it("waits for the first check", () => {
    expect(describeLane({ ...idle, gateway: "unknown" }).tone).toBe("unknown");
  });

  it("says the lane is free with and without a loaded model", () => {
    expect(describeLane({ ...idle, gateway: "ok" }).label).toBe("Lane free. No model loaded.");
    expect(describeLane({ ...idle, gateway: "ok", model: "qwen3:1.7b" }).label).toBe(
      "Lane free. qwen3:1.7b is loaded.",
    );
  });

  it("says the lane is busy and counts waiting jobs", () => {
    const lane = describeLane({ gateway: "ok", running: 1, queued: 2, model: "qwen3:1.7b" });
    expect(lane).toEqual({ tone: "busy", label: "Lane busy: qwen3:1.7b, 2 waiting" });
  });

  it("does not mention a queue when nothing waits", () => {
    expect(describeLane({ gateway: "ok", running: 1, queued: 0, model: undefined }).label).toBe(
      "Lane busy",
    );
  });

  it("asks for approval ahead of busy, singular and plural", () => {
    const one = describeLane({ ...idle, gateway: "ok", running: 1, waitingApproval: 1 });
    expect(one).toEqual({ tone: "attention", label: "A run needs your approval." });
    const two = describeLane({ ...idle, gateway: "ok", waitingApproval: 2 });
    expect(two.label).toBe("2 runs need your approval.");
  });

  it("does not hide a gateway problem behind an approval", () => {
    expect(describeLane({ ...idle, gateway: "unreachable", waitingApproval: 1 }).tone).toBe(
      "down",
    );
  });
});
