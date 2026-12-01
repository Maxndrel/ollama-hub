export interface SseMessage {
  readonly event: string;
  readonly data: string;
}

/** Incremental SSE parser. Feed it text chunks; it returns the complete messages so far. */
export function createSseParser(): (chunk: string) => SseMessage[] {
  let buffer = "";

  return (chunk) => {
    buffer = (buffer + chunk).replace(/\r\n/g, "\n");
    const messages: SseMessage[] = [];

    let boundary = buffer.indexOf("\n\n");
    while (boundary !== -1) {
      const block = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);

      let event = "message";
      const data: string[] = [];
      for (const line of block.split("\n")) {
        if (line.startsWith(":")) {
          continue;
        }
        if (line.startsWith("event:")) {
          event = line.slice("event:".length).trim();
        } else if (line.startsWith("data:")) {
          data.push(line.slice("data:".length).trimStart());
        }
      }
      if (data.length > 0) {
        messages.push({ event, data: data.join("\n") });
      }
      boundary = buffer.indexOf("\n\n");
    }
    return messages;
  };
}
