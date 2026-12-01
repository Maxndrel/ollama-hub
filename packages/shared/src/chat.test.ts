import { describe, expect, it } from "vitest";
import {
  MAX_CHAT_MESSAGE_CHARS,
  chatStreamEventSchema,
  sendMessageRequestSchema,
} from "./schemas/chat.js";

const ID = "3f2b8c1e-9a4d-4e6b-8f10-2d7c5a9b0e11";

describe("sendMessageRequestSchema", () => {
  it("accepts a minimal request and trims the message", () => {
    expect(sendMessageRequestSchema.parse({ message: "  hi  " })).toEqual({ message: "hi" });
  });

  it("accepts every optional field", () => {
    const parsed = sendMessageRequestSchema.parse({
      conversationId: ID,
      message: "hello",
      model: "qwen3:1.7b",
      think: false,
      systemPrompt: "Be brief.",
    });
    expect(parsed.conversationId).toBe(ID);
    expect(parsed.think).toBe(false);
  });

  it("rejects empty, oversized and malformed input", () => {
    expect(sendMessageRequestSchema.safeParse({ message: "   " }).success).toBe(false);
    expect(
      sendMessageRequestSchema.safeParse({ message: "x".repeat(MAX_CHAT_MESSAGE_CHARS + 1) })
        .success,
    ).toBe(false);
    expect(
      sendMessageRequestSchema.safeParse({ message: "hi", conversationId: "not-a-uuid" }).success,
    ).toBe(false);
  });
});

describe("chatStreamEventSchema", () => {
  it("parses each event type", () => {
    const events = [
      { type: "conversation", conversationId: ID, userMessageId: ID, title: "Hi", created: true },
      { type: "queued", jobId: "job-1", position: 2 },
      { type: "started", jobId: "job-1", expectModelLoad: true },
      { type: "thinking", delta: "hm" },
      { type: "content", delta: "Hello" },
      {
        type: "done",
        messageId: ID,
        doneReason: "stop",
        metrics: {
          promptTokens: 1,
          completionTokens: 2,
          durationMs: 3,
          loadDurationMs: 0,
          tokensPerSecond: 12.5,
        },
      },
      { type: "error", code: "queue_full", message: "busy", retryable: true },
    ];
    for (const event of events) {
      expect(chatStreamEventSchema.safeParse(event).success).toBe(true);
    }
  });

  it("rejects unknown types and invalid metrics", () => {
    expect(chatStreamEventSchema.safeParse({ type: "nope" }).success).toBe(false);
    expect(
      chatStreamEventSchema.safeParse({
        type: "done",
        messageId: ID,
        doneReason: "stop",
        metrics: {
          promptTokens: -1,
          completionTokens: 0,
          durationMs: 0,
          loadDurationMs: 0,
          tokensPerSecond: 0,
        },
      }).success,
    ).toBe(false);
  });
});
