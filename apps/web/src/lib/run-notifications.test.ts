// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { diffRuns, noticeText, showNotice, type RunNotice } from "./run-notifications";
import type { RunStatus, RunSummary } from "./runs-api";

function run(id: string, status: RunStatus, input = "do the task"): RunSummary {
  return {
    id,
    agentVersionId: "v1",
    status,
    priority: 0,
    input,
    output: null,
    error: null,
    metrics: null,
    createdAt: 0,
    startedAt: null,
    finishedAt: null,
  };
}

describe("diffRuns", () => {
  it("only records a baseline on the first call", () => {
    const result = diffRuns(null, [run("a", "waiting_approval"), run("b", "succeeded")]);
    expect(result.notices).toEqual([]);
    expect(result.next.get("a")).toBe("waiting_approval");
  });

  it("notifies when a run starts waiting for approval", () => {
    const first = diffRuns(null, [run("a", "running")]);
    const second = diffRuns(first.next, [run("a", "waiting_approval", "save a note")]);
    expect(second.notices).toEqual([{ runId: "a", kind: "approval", input: "save a note" }]);
  });

  it("does not repeat a notice while the status stays the same", () => {
    const first = diffRuns(null, [run("a", "waiting_approval")]);
    const second = diffRuns(first.next, [run("a", "waiting_approval")]);
    expect(second.notices).toEqual([]);
  });

  it("notifies when an active run succeeds or fails", () => {
    const first = diffRuns(null, [run("a", "running"), run("b", "running")]);
    const second = diffRuns(first.next, [run("a", "succeeded"), run("b", "failed")]);
    expect(second.notices.map((notice) => notice.kind)).toEqual(["succeeded", "failed"]);
  });

  it("does not notify for a cancelled run", () => {
    const first = diffRuns(null, [run("a", "running")]);
    const second = diffRuns(first.next, [run("a", "cancelled")]);
    expect(second.notices).toEqual([]);
  });

  it("notifies for a new run that is already waiting or already finished", () => {
    const first = diffRuns(null, [run("old", "succeeded")]);
    const second = diffRuns(first.next, [
      run("new1", "waiting_approval"),
      run("new2", "succeeded"),
      run("old", "succeeded"),
    ]);
    expect(second.notices.map((notice) => `${notice.runId}:${notice.kind}`)).toEqual([
      "new1:approval",
      "new2:succeeded",
    ]);
  });
});

describe("noticeText", () => {
  it("uses a title per kind and shortens long input", () => {
    const base: RunNotice = { runId: "a", kind: "approval", input: "a".repeat(150) };
    expect(noticeText(base).title).toBe("Approval needed");
    expect(noticeText(base).body).toBe(`${"a".repeat(100)}...`);
    expect(noticeText({ ...base, kind: "succeeded", input: "short" })).toEqual({
      title: "Run finished",
      body: "short",
    });
    expect(noticeText({ ...base, kind: "failed" }).title).toBe("Run failed");
  });
});

class FakeNotification {
  static permission: NotificationPermission = "granted";
  static created: FakeNotification[] = [];
  title: string;
  options: NotificationOptions | undefined;
  onclick: (() => void) | null = null;
  close = vi.fn();
  constructor(title: string, options?: NotificationOptions) {
    this.title = title;
    this.options = options;
    FakeNotification.created.push(this);
  }
}

function ThrowingNotification(): never {
  throw new TypeError("Illegal constructor");
}
ThrowingNotification.permission = "granted";

describe("showNotice", () => {
  const notice: RunNotice = { runId: "r1", kind: "approval", input: "save a note" };

  beforeEach(() => {
    FakeNotification.created = [];
    FakeNotification.permission = "granted";
    vi.stubGlobal("Notification", FakeNotification);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("shows a notification and opens the run when it is clicked", () => {
    const focus = vi.spyOn(window, "focus").mockImplementation(() => undefined);
    const onOpen = vi.fn();
    showNotice(notice, onOpen);

    const shown = FakeNotification.created.at(0);
    expect(FakeNotification.created).toHaveLength(1);
    expect(shown?.title).toBe("Approval needed");
    expect(shown?.options?.body).toBe("save a note");
    expect(shown?.options?.tag).toBe("run-r1-approval");

    shown?.onclick?.();
    expect(focus).toHaveBeenCalled();
    expect(onOpen).toHaveBeenCalledWith("r1");
    expect(shown?.close).toHaveBeenCalled();
  });

  it("does nothing when permission is not granted", () => {
    FakeNotification.permission = "denied";
    showNotice(notice, vi.fn());
    expect(FakeNotification.created).toHaveLength(0);
  });

  it("does not throw when the platform refuses to construct a notification", () => {
    vi.stubGlobal("Notification", ThrowingNotification);
    expect(() => {
      showNotice(notice, vi.fn());
    }).not.toThrow();
  });
});
