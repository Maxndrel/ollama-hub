import { mkdir, open, realpath, type FileHandle } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { defineTool, ToolExecutionError, type Tool } from "./types.js";

const DEFAULT_MAX_BYTES = 8192;
const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

export interface WriteNoteOptions {
  /** Folder the tool may write into. It is created on first use if missing. */
  readonly root: string;
  readonly maxBytes?: number | undefined;
}

async function createExclusive(path: string, name: string): Promise<FileHandle> {
  try {
    // "wx" fails if the name exists, even as a symlink, so nothing is overwritten or followed.
    return await open(path, "wx", 0o600);
  } catch (error) {
    const exists = error instanceof Error && "code" in error && error.code === "EEXIST";
    if (exists) {
      throw new ToolExecutionError(`A note named "${name}" already exists. Choose another name.`);
    }
    throw error;
  }
}

export function createWriteNoteTool(options: WriteNoteOptions): Tool {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  return defineTool({
    name: "write_note",
    description:
      "Save a new text note in the sandbox folder. It never overwrites an existing note, so pick a new name each time.",
    permission: "write",
    parameters: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description:
            'File name such as "todo.txt". Letters, digits, dots, dashes and underscores only, no folders.',
        },
        content: { type: "string", description: "The text to save." },
      },
      required: ["name", "content"],
      additionalProperties: false,
    },
    argsSchema: z.object({
      name: z
        .string()
        .regex(NAME_PATTERN, "Use letters, digits, dots, dashes or underscores only, no folders."),
      content: z.string().min(1).max(100_000),
    }),
    execute: async ({ name, content }) => {
      if (content.includes("\0")) {
        throw new ToolExecutionError("Notes must be plain text.");
      }
      const bytes = Buffer.byteLength(content, "utf8");
      if (bytes > maxBytes) {
        throw new ToolExecutionError(
          `The note is ${String(bytes)} bytes. The limit is ${String(maxBytes)} bytes.`,
        );
      }
      await mkdir(options.root, { recursive: true });
      const rootReal = await realpath(options.root);
      const handle = await createExclusive(join(rootReal, name), name);
      try {
        await handle.writeFile(content, "utf8");
      } finally {
        await handle.close();
      }
      return `Saved ${name} (${String(bytes)} bytes).`;
    },
  });
}
