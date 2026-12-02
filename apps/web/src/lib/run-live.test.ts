import { describe, expect, it } from "vitest";
import { INITIAL_LIVE, connectionClosed, reduceLive } from "./run-live";
import type { RunEvent } from "./runs-api";

function play(events: readonly RunEvent[]): ReturnType<typeof reduceLive> {
  return events.reduce((state, event) => reduceLive(state, event), INITIAL_LIVE);
}

describe("reduceLive", () => {
  it("merges consecutive content deltas into one text item", () => {
    const state = play([
      { type: "content", delta: "Hel" },
      { type: "content", delta: "lo" },
    ]);
    expect(state.items).toEqual([{ id: 0, kind: "text", text: "Hello" }]);
  });

  it("replaces the queue position instead of stacking entries", () => {
    const state = play([
      { type: "queued", jobId: "j", position: 3 },
      { type: "queued", jobId: "j", position: 1 },
    ]);
    expect(state.items).toEqual([{ id: 0, kind: "queued", position: 1 }]);
  });

  it("records a tool call and its result in order", () => {
    const state = play([
      { type: "step", step: 1, maxSteps: 5 },
      { type: "tool_call", name: "current_time", arguments: { timeZone: "Africa/Lagos" } },
      { type: "tool_result", name: "current_time", ok: true, content: "12:00" },
    ]);
    expect(state.items.map((item) => item.kind)).toEqual(["step", "tool_call", "tool_result"]);
    expect(state.items[1]).toMatchObject({ args: '{"timeZone":"Africa/Lagos"}' });
  });

  it("stores the run id and finishes on done", () => {
    const state = play([
      { type: "run", runId: "r1" },
      {
        type: "done",
        runId: "r1",
        output: "ok",
        metrics: { promptTokens: 1, completionTokens: 2, durationMs: 3 },
      },
    ]);
    expect(state).toMatchObject({ phase: "done", runId: "r1", output: "ok" });
  });

  it("marks the run failed with the error message", () => {
    const state = play([
      { type: "error", code: "cancelled", message: "The request was cancelled." },
    ]);
    expect(state).toMatchObject({ phase: "failed", error: "The request was cancelled." });
  });

  it("only treats a closed stream as lost while still streaming", () => {
    expect(connectionClosed(INITIAL_LIVE).phase).toBe("failed");
    const finished = { ...INITIAL_LIVE, phase: "done" as const };
    expect(connectionClosed(finished)).toBe(finished);
  });
});
