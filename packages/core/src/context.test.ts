import { describe, expect, it } from "vitest";
import type { ChatMessage, ChatRole } from "./backend.js";
import {
  ContextTooLargeError,
  buildContext,
  estimateMessageTokens,
  estimateTokens,
} from "./context.js";

/** 30 characters is 10 tokens plus 4 overhead, so 14 tokens. */
function message(role: ChatRole, size = 30): ChatMessage {
  return { role, content: "x".repeat(size) };
}

function conversation(roles: readonly ChatRole[]): ChatMessage[] {
  return roles.map((role) => message(role));
}

const ALTERNATING: readonly ChatRole[] = [
  "user",
  "assistant",
  "user",
  "assistant",
  "user",
  "assistant",
  "user",
];

describe("token estimates", () => {
  it("rounds up and adds per-message overhead", () => {
    expect(estimateTokens("")).toBe(0);
    expect(estimateTokens("abcd")).toBe(2);
    expect(estimateMessageTokens(message("user"))).toBe(14);
  });
});

describe("buildContext", () => {
  it("keeps everything when it fits", () => {
    const result = buildContext({
      history: conversation(["user", "assistant", "user"]),
      numCtx: 4096,
      replyReserve: 512,
    });
    expect(result.messages).toHaveLength(3);
    expect(result.droppedCount).toBe(0);
    expect(result.estimatedTokens).toBe(42);
  });

  it("drops the oldest messages first", () => {
    const result = buildContext({
      history: conversation(ALTERNATING),
      numCtx: 100,
      replyReserve: 20,
    });
    expect(result.messages).toHaveLength(5);
    expect(result.droppedCount).toBe(2);
    expect(result.estimatedTokens).toBe(70);
    expect(result.messages.at(0)?.role).toBe("user");
  });

  it("never starts the window with an orphaned reply", () => {
    const result = buildContext({
      history: conversation(["user", "assistant", "user", "assistant", "user"]),
      numCtx: 80,
      replyReserve: 20,
    });
    expect(result.messages).toHaveLength(3);
    expect(result.droppedCount).toBe(2);
    expect(result.estimatedTokens).toBe(42);
    expect(result.messages.at(0)?.role).toBe("user");
  });

  it("counts the system prompt against the budget and puts it first", () => {
    const result = buildContext({
      systemPrompt: "y".repeat(30),
      history: conversation(ALTERNATING),
      numCtx: 100,
      replyReserve: 20,
    });
    expect(result.messages.at(0)?.role).toBe("system");
    expect(result.messages).toHaveLength(4);
    expect(result.droppedCount).toBe(4);
    expect(result.estimatedTokens).toBe(56);
  });

  it("ignores an empty system prompt", () => {
    const result = buildContext({
      systemPrompt: "",
      history: conversation(["user"]),
      numCtx: 100,
      replyReserve: 20,
    });
    expect(result.messages).toHaveLength(1);
    expect(result.messages.at(0)?.role).toBe("user");
  });

  it("throws when the newest message cannot fit by itself", () => {
    expect(() =>
      buildContext({ history: [message("user", 300)], numCtx: 100, replyReserve: 20 }),
    ).toThrow(ContextTooLargeError);
  });

  it("rejects an empty history and invalid sizes", () => {
    expect(() => buildContext({ history: [], numCtx: 100, replyReserve: 20 })).toThrow(RangeError);
    expect(() => buildContext({ history: [message("user")], numCtx: 0, replyReserve: 0 })).toThrow(
      RangeError,
    );
  });
});
