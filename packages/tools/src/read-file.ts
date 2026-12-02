import { open, realpath, stat } from "node:fs/promises";
import { isAbsolute, resolve, sep } from "node:path";
import { z } from "zod";
import { defineTool, ToolExecutionError, type Tool } from "./types.js";

const DEFAULT_MAX_BYTES = 16_384;

export interface ReadFileOptions {
  /** Folder the tool may read from. Nothing outside it is reachable. */
  readonly root: string;
  readonly maxBytes?: number | undefined;
}

export function createReadFileTool(options: ReadFileOptions): Tool {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  return defineTool({
    name: "read_file",
    description:
      "Read a UTF-8 text file from the sandbox folder. The path is relative to that folder.",
    permission: "read",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: 'Relative file path, for example "notes/todo.txt".' },
      },
      required: ["path"],
      additionalProperties: false,
    },
    argsSchema: z.object({ path: z.string().min(1).max(500) }),
    execute: async ({ path }) => {
      if (path.includes("\0") || isAbsolute(path)) {
        throw new ToolExecutionError("Use a relative path inside the sandbox folder.");
      }
      let rootReal: string;
      try {
        rootReal = await realpath(options.root);
      } catch {
        throw new ToolExecutionError("The sandbox folder is not available.");
      }
      let real: string;
      try {
        // realpath follows symlinks, so a link pointing outside the sandbox is caught below.
        real = await realpath(resolve(rootReal, path));
      } catch {
        throw new ToolExecutionError("File not found.");
      }
      if (real !== rootReal && !real.startsWith(rootReal + sep)) {
        throw new ToolExecutionError("That path is outside the sandbox folder.");
      }
      const info = await stat(real);
      if (!info.isFile()) {
        throw new ToolExecutionError("That path is not a regular file.");
      }
      const handle = await open(real, "r");
      try {
        const buffer = Buffer.alloc(maxBytes);
        const { bytesRead } = await handle.read(buffer, 0, maxBytes, 0);
        const slice = buffer.subarray(0, bytesRead);
        if (slice.includes(0)) {
          throw new ToolExecutionError("That file looks binary, not text.");
        }
        const text = slice.toString("utf8");
        return info.size > maxBytes
          ? `${text}\n[file truncated at ${String(maxBytes)} bytes]`
          : text;
      } finally {
        await handle.close();
      }
    },
  });
}
