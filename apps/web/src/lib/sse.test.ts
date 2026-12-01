import { describe, expect, it } from "vitest";
import { createSseParser } from "./sse";

describe("createSseParser", () => {
  it("parses complete messages", () => {
    const parse = createSseParser();
    const messages = parse('event: content\ndata: {"a":1}\n\nevent: done\ndata: {}\n\n');
    expect(messages).toEqual([
      { event: "content", data: '{"a":1}' },
      { event: "done", data: "{}" },
    ]);
  });

  it("handles a message split across chunks", () => {
    const parse = createSseParser();
    expect(parse("event: con")).toEqual([]);
    expect(parse("tent\ndata: hel")).toEqual([]);
    expect(parse("lo\n\n")).toEqual([{ event: "content", data: "hello" }]);
  });

  it("ignores keep-alive comments", () => {
    const parse = createSseParser();
    expect(parse(": keepalive\n\n")).toEqual([]);
  });

  it("handles CRLF line endings, even when split across chunks", () => {
    const parse = createSseParser();
    expect(parse("event: x\r")).toEqual([]);
    expect(parse("\ndata: y\r\n\r\n")).toEqual([{ event: "x", data: "y" }]);
  });
});
