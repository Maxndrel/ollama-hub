import { describe, expect, it } from "vitest";
import { CORE_VERSION } from "./index.js";

describe("@hub/core", () => {
  it("exports the package version", () => {
    expect(CORE_VERSION).toBe("0.1.0");
  });
});
