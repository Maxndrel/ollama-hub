import { mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ToolExecutionError, ToolInputError } from "./types.js";
import { createWriteNoteTool } from "./write-note.js";

let root = "";

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "write-note-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("write_note", () => {
  it("saves a note and reports its size", async () => {
    const tool = createWriteNoteTool({ root });
    const result = await tool.run({ name: "todo.txt", content: "milk" });
    expect(result).toContain("todo.txt");
    expect(await readFile(join(root, "todo.txt"), "utf8")).toBe("milk");
  });

  it("never overwrites an existing note", async () => {
    const tool = createWriteNoteTool({ root });
    await tool.run({ name: "todo.txt", content: "first" });
    await expect(tool.run({ name: "todo.txt", content: "second" })).rejects.toBeInstanceOf(
      ToolExecutionError,
    );
    expect(await readFile(join(root, "todo.txt"), "utf8")).toBe("first");
  });

  it.each(["../escape.txt", "sub/a.txt", ".hidden", "a b.txt", "/etc/passwd"])(
    "rejects the name %s",
    async (name) => {
      const tool = createWriteNoteTool({ root });
      await expect(tool.run({ name, content: "x" })).rejects.toBeInstanceOf(ToolInputError);
    },
  );

  it("rejects a note over the size limit", async () => {
    const tool = createWriteNoteTool({ root, maxBytes: 10 });
    await expect(tool.run({ name: "big.txt", content: "x".repeat(11) })).rejects.toBeInstanceOf(
      ToolExecutionError,
    );
  });

  it("does not follow a symlink planted at the target name", async () => {
    const outside = await mkdtemp(join(tmpdir(), "write-note-outside-"));
    try {
      const victim = join(outside, "victim.txt");
      await symlink(victim, join(root, "link.txt"));
      const tool = createWriteNoteTool({ root });
      await expect(tool.run({ name: "link.txt", content: "pwned" })).rejects.toBeInstanceOf(
        ToolExecutionError,
      );
      await expect(readFile(victim, "utf8")).rejects.toThrow();
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it("creates the sandbox folder when it is missing", async () => {
    const nested = join(root, "nested");
    const tool = createWriteNoteTool({ root: nested });
    await tool.run({ name: "a.txt", content: "hi" });
    expect(await readFile(join(nested, "a.txt"), "utf8")).toBe("hi");
  });
});
