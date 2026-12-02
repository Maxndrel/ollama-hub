import { z } from "zod";
import { defineTool, ToolExecutionError, type Tool } from "./types.js";

export interface CurrentTimeOptions {
  readonly now?: (() => Date) | undefined;
}

export function createCurrentTimeTool(options: CurrentTimeOptions = {}): Tool {
  const now = options.now ?? (() => new Date());
  return defineTool({
    name: "current_time",
    description: "Get the current date and time, optionally in an IANA time zone.",
    permission: "read",
    parameters: {
      type: "object",
      properties: {
        timeZone: {
          type: "string",
          description: 'IANA time zone such as "Europe/Berlin". Omit for UTC.',
        },
      },
      additionalProperties: false,
    },
    argsSchema: z.object({ timeZone: z.string().min(1).max(100).optional() }),
    execute: ({ timeZone }) => {
      const date = now();
      const utc = `${date.toISOString()} (UTC)`;
      if (timeZone === undefined) {
        return Promise.resolve(utc);
      }
      try {
        const local = new Intl.DateTimeFormat("en-GB", {
          timeZone,
          dateStyle: "full",
          timeStyle: "long",
        }).format(date);
        return Promise.resolve(`${local}\n${utc}`);
      } catch {
        return Promise.reject(new ToolExecutionError(`Unknown time zone "${timeZone}".`));
      }
    },
  });
}
