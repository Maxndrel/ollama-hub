import { describe, expect, it } from "vitest";
import { assessFit, usedByOthers } from "./model-fit.js";

const GIB = 1024 ** 3;

describe("assessFit", () => {
  const base = { numCtx: 4096, gpuTotalBytes: 4 * GIB, gpuUsedByOthersBytes: 0.3 * GIB };

  it("marks a small model as fitting in VRAM", () => {
    expect(assessFit({ ...base, modelSizeBytes: 1.4 * GIB }).level).toBe("gpu");
  });

  it("marks a 7B model as partial offload", () => {
    expect(assessFit({ ...base, modelSizeBytes: 4.7 * GIB }).level).toBe("partial");
  });

  it("marks a huge model as CPU-heavy", () => {
    expect(assessFit({ ...base, modelSizeBytes: 12 * GIB }).level).toBe("cpu");
  });

  it("never reports negative availability", () => {
    const result = assessFit({ ...base, gpuUsedByOthersBytes: 9 * GIB, modelSizeBytes: GIB });
    expect(result.availableBytes).toBe(0);
    expect(result.level).toBe("cpu");
  });
});

describe("usedByOthers", () => {
  it("subtracts what Ollama holds", () => {
    expect(usedByOthers(1701, 1400)).toBe(301);
  });
  it("clamps at zero", () => {
    expect(usedByOthers(100, 400)).toBe(0);
  });
});
