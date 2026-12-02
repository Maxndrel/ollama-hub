import { describe, expect, it } from "vitest";
import { parseNvidiaSmi } from "./gpu.js";

describe("parseNvidiaSmi", () => {
  it("parses a normal line", () => {
    const [gpu] = parseNvidiaSmi("NVIDIA GeForce GTX 1050, 4096, 1701, 2334, 47\n");
    expect(gpu).toEqual({
      name: "NVIDIA GeForce GTX 1050",
      totalMib: 4096,
      usedMib: 1701,
      freeMib: 2334,
      temperatureC: 47,
    });
  });

  it("keeps the GPU when temperature is N/A", () => {
    const [gpu] = parseNvidiaSmi("GPU, 4096, 10, 4086, [N/A]");
    expect(gpu?.temperatureC).toBeUndefined();
  });

  it("returns an empty list for garbage", () => {
    expect(parseNvidiaSmi("")).toEqual([]);
    expect(parseNvidiaSmi("No devices were found")).toEqual([]);
  });
});
