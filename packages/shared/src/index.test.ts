import { describe, expect, it } from "vitest";
import { SHARED_VERSION } from "./index.js";

describe("@hub/shared", () => {
  it("exports the package version", () => {
    expect(SHARED_VERSION).toBe("0.1.0");
  });
});
