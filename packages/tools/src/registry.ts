import { ToolExecutionError, ToolInputError, type Tool, type ToolPermission } from "./types.js";

export const DEFAULT_MAX_OUTPUT_CHARS = 3000;

export interface ToolInfo {
  readonly name: string;
  readonly description: string;
  readonly permission: ToolPermission;
  readonly parameters: Readonly<Record<string, unknown>>;
}

export interface ToolResult {
  readonly ok: boolean;
  /** Text that goes back to the model. */
  readonly content: string;
}

export interface ExecuteOptions {
  readonly signal?: AbortSignal | undefined;
  readonly maxOutputChars?: number | undefined;
  /** Called for unexpected errors. The model only ever sees a generic message. */
  readonly onError?: ((name: string, error: unknown) => void) | undefined;
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}\n[output truncated]` : text;
}

export class ToolRegistry {
  private readonly tools = new Map<string, Tool>();

  public constructor(tools: readonly Tool[]) {
    for (const tool of tools) {
      if (this.tools.has(tool.name)) {
        throw new Error(`Duplicate tool name: ${tool.name}`);
      }
      this.tools.set(tool.name, tool);
    }
  }

  public list(): readonly ToolInfo[] {
    return [...this.tools.values()].map((tool) => ({
      name: tool.name,
      description: tool.description,
      permission: tool.permission,
      parameters: tool.parameters,
    }));
  }

  public has(name: string): boolean {
    return this.tools.has(name);
  }

  /** Names that are not registered, for validating an agent's tool list. */
  public unknownNames(names: readonly string[]): readonly string[] {
    return names.filter((name) => !this.tools.has(name));
  }

  /** Tool definitions in the shape the model backend expects. Unknown names are skipped. */
  public definitions(names: readonly string[]): readonly {
    readonly name: string;
    readonly description: string;
    readonly parameters: Readonly<Record<string, unknown>>;
  }[] {
    const found: {
      name: string;
      description: string;
      parameters: Readonly<Record<string, unknown>>;
    }[] = [];
    for (const name of names) {
      const tool = this.tools.get(name);
      if (tool !== undefined) {
        found.push({ name: tool.name, description: tool.description, parameters: tool.parameters });
      }
    }
    return found;
  }

  public async execute(
    name: string,
    rawArgs: unknown,
    options: ExecuteOptions = {},
  ): Promise<ToolResult> {
    const tool = this.tools.get(name);
    if (tool === undefined) {
      return { ok: false, content: `Unknown tool "${name}".` };
    }
    const max = options.maxOutputChars ?? DEFAULT_MAX_OUTPUT_CHARS;
    try {
      const output = await tool.run(rawArgs, options.signal);
      return { ok: true, content: truncate(output, max) };
    } catch (error) {
      if (error instanceof ToolInputError) {
        return { ok: false, content: `Invalid arguments for ${name}: ${error.message}` };
      }
      if (error instanceof ToolExecutionError) {
        return { ok: false, content: error.message };
      }
      if (options.signal?.aborted === true) {
        throw error;
      }
      options.onError?.(name, error);
      return { ok: false, content: `The ${name} tool failed.` };
    }
  }
}
