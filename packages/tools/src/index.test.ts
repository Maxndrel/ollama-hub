import { describe, expect, it } from "vitest";
import { TOOLS_VERSION } from "./index.js";

describe("@hub/tools", () => {
  it("exports the package version", () => {
    expect(TOOLS_VERSION).toBe("0.1.0");
  });
});
