import { describe, expect, it, vi } from "vitest";
import type { ModelSettings } from "@hub/shared";
import { createModelSettingsResolver, effectiveReserve } from "./model-settings.js";

function setup(
  row: Partial<ModelSettings> | null,
  capabilities: readonly string[] | Error = ["completion", "tools", "thinking"],
  think = false,
) {
  const showModel = vi.fn((name: string) =>
    capabilities instanceof Error
      ? Promise.reject(capabilities)
      : Promise.resolve({ name, capabilities }),
  );
  const resolve = createModelSettingsResolver({
    settings: {
      get: (model) =>
        Promise.resolve(
          row === null ? null : { model, numCtx: null, thinkDefault: null, updatedAt: 1, ...row },
        ),
    },
    backend: { showModel },
    defaults: { numCtx: 8192, think },
  });
  return { resolve, showModel };
}

describe("model settings resolver", () => {
  it("uses the defaults when there is no row", async () => {
    const { resolve, showModel } = setup(null);
    expect(await resolve("m")).toEqual({ numCtx: 8192, think: false, numPredict: undefined });
    expect(showModel).not.toHaveBeenCalled();
  });

  it("uses a stored context size", async () => {
    const { resolve } = setup({ numCtx: 4096 });
    expect((await resolve("m")).numCtx).toBe(4096);
  });

  it("turns thinking on with a token cap when the model supports it", async () => {
    const { resolve } = setup({ numCtx: 4096, thinkDefault: true });
    expect(await resolve("m")).toEqual({ numCtx: 4096, think: true, numPredict: 2048 });
  });

  it("lets the request override the stored thinking default", async () => {
    const { resolve } = setup({ thinkDefault: true });
    expect((await resolve("m", { think: false })).think).toBe(false);
  });

  it("never enables thinking for a model without the capability", async () => {
    const { resolve } = setup({ thinkDefault: true }, ["completion", "tools"]);
    const result = await resolve("m", { think: true });
    expect(result.think).toBe(false);
    expect(result.numPredict).toBeUndefined();
  });

  it("asks about capabilities once per model, but retries after a failure", async () => {
    const ok = setup({ thinkDefault: true });
    await ok.resolve("m");
    await ok.resolve("m");
    expect(ok.showModel).toHaveBeenCalledTimes(1);

    const broken = setup({ thinkDefault: true }, new Error("down"));
    expect((await broken.resolve("m")).think).toBe(false);
    await broken.resolve("m");
    expect(broken.showModel).toHaveBeenCalledTimes(2);
  });

  it("keeps the reply reserve valid for small contexts", () => {
    expect(effectiveReserve(1024, 8192)).toBe(1024);
    expect(effectiveReserve(1024, 1024)).toBe(512);
  });
});
