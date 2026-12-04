import type { ModelBackend } from "./backend.js";
import type { ModelSettingsRepo } from "./repositories.js";

export interface ResolvedModelSettings {
  readonly numCtx: number;
  readonly think: boolean;
  /** Hard cap on generated tokens. Set only when thinking is on. */
  readonly numPredict: number | undefined;
}

export interface ModelSettingsOverride {
  readonly think?: boolean | undefined;
}

export type ModelSettingsResolver = (
  model: string,
  override?: ModelSettingsOverride,
) => Promise<ResolvedModelSettings>;

export interface ModelSettingsResolverOptions {
  readonly settings: Pick<ModelSettingsRepo, "get">;
  readonly backend: Pick<ModelBackend, "showModel">;
  readonly defaults: { readonly numCtx: number; readonly think: boolean };
}

/** With thinking on, small models can fill the whole window. Cap the reply at half of it. */
export function thinkingTokenCap(numCtx: number): number {
  return Math.floor(numCtx / 2);
}

/** Keeps the reply reserve valid when a model has a smaller context than the default. */
export function effectiveReserve(replyReserve: number, numCtx: number): number {
  return Math.min(replyReserve, Math.floor(numCtx / 2));
}

export function createModelSettingsResolver(
  options: ModelSettingsResolverOptions,
): ModelSettingsResolver {
  const thinkingSupport = new Map<string, boolean>();

  async function supportsThinking(model: string): Promise<boolean> {
    const cached = thinkingSupport.get(model);
    if (cached !== undefined) {
      return cached;
    }
    try {
      const details = await options.backend.showModel(model);
      const supported = details.capabilities.includes("thinking");
      thinkingSupport.set(model, supported);
      return supported;
    } catch {
      // Unknown: send no thinking request now, and ask again next time.
      return false;
    }
  }

  return async (model, override) => {
    const row = await options.settings.get(model);
    const numCtx = row?.numCtx ?? options.defaults.numCtx;
    const wanted = override?.think ?? row?.thinkDefault ?? options.defaults.think;
    const think = wanted && (await supportsThinking(model));
    return { numCtx, think, numPredict: think ? thinkingTokenCap(numCtx) : undefined };
  };
}
