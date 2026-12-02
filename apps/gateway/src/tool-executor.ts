import type { RunToolExecutor, RunToolPermission } from "@hub/core";
import type { ToolRegistry } from "@hub/tools";

/** Adapts the tool registry to the small interface the agent runner depends on. */
export function createRunToolExecutor(
  registry: Pick<ToolRegistry, "list" | "definitions" | "execute">,
  onError?: (name: string, error: unknown) => void,
): RunToolExecutor {
  const permissions = new Map<string, RunToolPermission>(
    registry.list().map((tool) => [tool.name, tool.permission]),
  );
  return {
    definitions: (names) => registry.definitions(names),
    permission: (name) => permissions.get(name),
    execute: (name, args, signal) => registry.execute(name, args, { signal, onError }),
  };
}
