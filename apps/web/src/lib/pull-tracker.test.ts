import { describe, expect, it } from "vitest";
import { createPullTracker } from "./pull-tracker";

describe("createPullTracker", () => {
  it("returns null before any layer has a size", () => {
    const track = createPullTracker();
    expect(track({})).toBeNull();
  });

  it("combines layers instead of resetting for each one", () => {
    const track = createPullTracker();
    expect(track({ digest: "a", completed: 50, total: 100 })).toBe(50);
    expect(track({ digest: "a", completed: 100, total: 100 })).toBe(100);
    expect(track({ digest: "b", completed: 0, total: 100 })).toBe(50);
    expect(track({ digest: "b", completed: 100, total: 100 })).toBe(100);
  });
});
