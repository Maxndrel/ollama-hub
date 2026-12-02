import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ToolRegistry, defineTool } from "@hub/tools";
import { createRunToolExecutor } from "./tool-executor.js";

const echo = defineTool({
  name: "echo",
  description: "Echoes text",
  permission: "read",
  parameters: { type: "object" },
  argsSchema: z.object({ text: z.string() }),
  execute: (args) => Promise.resolve(args.text),
});

const writer = defineTool({
  name: "write_note",
  description: "Writes a note",
  permission: "write",
  parameters: { type: "object" },
  argsSchema: z.object({}),
  execute: () => Promise.resolve("saved"),
});

const broken = defineTool({
  name: "broken",
  description: "Always fails",
  permission: "read",
  parameters: { type: "object" },
  argsSchema: z.object({}),
  execute: () => Promise.reject(new Error("boom")),
});

function setup(onError?: (name: string, error: unknown) => void) {
  const registry = new ToolRegistry([echo, writer, broken]);
  return createRunToolExecutor(registry, onError);
}

describe("createRunToolExecutor", () => {
  it("returns definitions and skips unknown names", () => {
    const executor = setup();
    expect(executor.definitions(["echo", "nope"])).toEqual([
      { name: "echo", description: "Echoes text", parameters: { type: "object" } },
    ]);
  });

  it("reports each tool's permission level", () => {
    const executor = setup();
    expect(executor.permission("echo")).toBe("read");
    expect(executor.permission("write_note")).toBe("write");
    expect(executor.permission("nope")).toBeUndefined();
  });

  it("runs a tool and returns its output", async () => {
    const executor = setup();
    const result = await executor.execute("echo", { text: "hi" }, new AbortController().signal);
    expect(result).toEqual({ ok: true, content: "hi" });
  });

  it("returns invalid arguments as a failed result", async () => {
    const executor = setup();
    const result = await executor.execute("echo", { text: 5 }, new AbortController().signal);
    expect(result.ok).toBe(false);
    expect(result.content).toContain("Invalid arguments for echo");
  });

  it("reports unexpected errors and hides the details from the model", async () => {
    const onError = vi.fn<(name: string, error: unknown) => void>();
    const executor = setup(onError);
    const result = await executor.execute("broken", {}, new AbortController().signal);
    expect(result).toEqual({ ok: false, content: "The broken tool failed." });
    expect(onError).toHaveBeenCalledWith("broken", expect.any(Error));
  });
});
