import type { z } from "zod";

export type ToolPermission = "read" | "write" | "dangerous";

/** The arguments the model sent do not match the tool's schema. */
export class ToolInputError extends Error {
  public readonly kind = "tool_input";
  public constructor(message: string) {
    super(message);
    this.name = "ToolInputError";
  }
}

/** An expected failure whose message is safe to show to the model. */
export class ToolExecutionError extends Error {
  public readonly kind = "tool_execution";
  public constructor(message: string) {
    super(message);
    this.name = "ToolExecutionError";
  }
}

export interface ToolSpec<A> {
  readonly name: string;
  readonly description: string;
  readonly permission: ToolPermission;
  /** JSON Schema sent to the model. Keep it in sync with `argsSchema`. */
  readonly parameters: Readonly<Record<string, unknown>>;
  readonly argsSchema: z.ZodType<A, z.ZodTypeDef, unknown>;
  execute(args: A, signal?: AbortSignal): Promise<string>;
}

/** A tool with its argument type erased, so tools of different shapes can share a registry. */
export interface Tool {
  readonly name: string;
  readonly description: string;
  readonly permission: ToolPermission;
  readonly parameters: Readonly<Record<string, unknown>>;
  run(rawArgs: unknown, signal?: AbortSignal): Promise<string>;
}

export function defineTool<A>(spec: ToolSpec<A>): Tool {
  return {
    name: spec.name,
    description: spec.description,
    permission: spec.permission,
    parameters: spec.parameters,
    run: (rawArgs, signal) => {
      const parsed = spec.argsSchema.safeParse(rawArgs);
      if (!parsed.success) {
        const summary = parsed.error.issues
          .map((issue) => `${issue.path.join(".") || "(arguments)"}: ${issue.message}`)
          .join("; ");
        return Promise.reject(new ToolInputError(summary));
      }
      return spec.execute(parsed.data, signal);
    },
  };
}
