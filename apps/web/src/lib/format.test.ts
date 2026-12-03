import { describe, expect, it } from "vitest";
import { timeAgo } from "./format";

const NOW = 1_000_000_000_000;

describe("timeAgo", () => {
  it("says just now for the last few seconds", () => {
    expect(timeAgo(NOW - 10_000, NOW)).toBe("just now");
  });

  it("counts minutes, hours and days", () => {
    expect(timeAgo(NOW - 120_000, NOW)).toBe("2 min ago");
    expect(timeAgo(NOW - 2 * 3_600_000, NOW)).toBe("2 h ago");
    expect(timeAgo(NOW - 3 * 86_400_000, NOW)).toBe("3 d ago");
  });

  it("rolls 59.5 minutes over to an hour", () => {
    expect(timeAgo(NOW - 3_570_000, NOW)).toBe("1 h ago");
  });

  it("never goes negative for a future time", () => {
    expect(timeAgo(NOW + 5_000, NOW)).toBe("just now");
  });
});
