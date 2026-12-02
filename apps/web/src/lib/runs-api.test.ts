import { describe, expect, it } from "vitest";
import { pendingApproval, type RunDetail } from "./runs-api";

type Step = RunDetail["steps"][number];

function approvalStep(idx: number, payload: unknown): Step {
  return {
    id: `s${String(idx)}`,
    runId: "r",
    idx,
    type: "approval",
    payload,
    durationMs: null,
    createdAt: idx,
  };
}

function runWith(status: RunDetail["status"], steps: Step[]): RunDetail {
  return {
    id: "r",
    agentVersionId: "v",
    status,
    priority: 50,
    input: "x",
    output: null,
    error: null,
    metrics: null,
    createdAt: 1,
    startedAt: 2,
    finishedAt: null,
    steps,
  };
}

const requested = { state: "requested", name: "write_note", arguments: { name: "a.txt" } };

describe("pendingApproval", () => {
  it("returns the open request while the run waits", () => {
    const run = runWith("waiting_approval", [approvalStep(1, requested)]);
    expect(pendingApproval(run)).toMatchObject({ state: "requested", name: "write_note" });
  });

  it("returns null unless the run is waiting", () => {
    expect(pendingApproval(runWith("running", [approvalStep(1, requested)]))).toBeNull();
  });

  it("returns null when the latest approval step is already answered", () => {
    const run = runWith("waiting_approval", [
      approvalStep(1, requested),
      approvalStep(2, { state: "approved", name: "write_note" }),
    ]);
    expect(pendingApproval(run)).toBeNull();
  });

  it("uses the latest request when a run asked more than once", () => {
    const run = runWith("waiting_approval", [
      approvalStep(1, requested),
      approvalStep(2, { state: "approved", name: "write_note" }),
      approvalStep(3, { state: "requested", name: "write_note", arguments: { name: "b.txt" } }),
    ]);
    expect(pendingApproval(run)).toMatchObject({ arguments: { name: "b.txt" } });
  });
});
