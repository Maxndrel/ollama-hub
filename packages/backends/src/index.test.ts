import { describe, expect, it } from "vitest";
import { BACKENDS_VERSION } from "./index.js";

describe("@hub/backends", () => {
  it("exports the package version", () => {
    expect(BACKENDS_VERSION).toBe("0.1.0");
  });
});
