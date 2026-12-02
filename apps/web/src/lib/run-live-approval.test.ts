import { describe, expect, it } from "vitest";
import { INITIAL_LIVE, awaitingApproval, reduceLive } from "./run-live";
import type { RunEvent } from "./runs-api";

function play(events: readonly RunEvent[]): ReturnType<typeof reduceLive> {
  return events.reduce((state, event) => reduceLive(state, event), INITIAL_LIVE);
}

describe("live approvals", () => {
  it("waits for an answer after approval_required", () => {
    const state = play([
      { type: "approval_required", name: "write_note", arguments: { name: "a.txt" } },
    ]);
    expect(awaitingApproval(state)).toMatchObject({ kind: "approval", name: "write_note" });
  });

  it("stops waiting once the result arrives and records it", () => {
    const state = play([
      { type: "approval_required", name: "write_note", arguments: {} },
      { type: "approval_result", name: "write_note", approved: false, reason: "No thanks." },
    ]);
    expect(awaitingApproval(state)).toBeNull();
    expect(state.items.at(-1)).toMatchObject({
      kind: "approval_result",
      approved: false,
      reason: "No thanks.",
    });
  });

  it("does not wait on a finished run", () => {
    const state = play([
      { type: "approval_required", name: "write_note", arguments: {} },
      { type: "error", code: "cancelled", message: "The request was cancelled." },
    ]);
    expect(awaitingApproval(state)).toBeNull();
  });
});
