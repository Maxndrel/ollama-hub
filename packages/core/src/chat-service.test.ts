import { describe, expect, it } from "vitest";
import type { Message } from "@hub/shared";
import {
  BackendOverloadedError,
  BackendProtocolError,
  BackendUnavailableError,
  ModelNotFoundError,
  RequestAbortedError,
} from "./backend-errors.js";
import { deriveTitle, describeChatError, toChatHistory } from "./chat-service.js";
import { JobCancelledError, JobTimeoutError, QueueClosedError } from "./queue-errors.js";

const ID = "3f2b8c1e-9a4d-4e6b-8f10-2d7c5a9b0e11";

function stored(role: Message["role"], content: string, extra: Partial<Message> = {}): Message {
  return {
    id: ID,
    conversationId: ID,
    role,
    content,
    thinking: null,
    toolCalls: null,
    toolName: null,
    metrics: null,
    createdAt: 1,
    ...extra,
  };
}

describe("deriveTitle", () => {
  it("collapses whitespace", () => {
    expect(deriveTitle("  hello \n\n  world  ")).toBe("hello world");
  });

  it("cuts long messages to 60 characters with an ellipsis", () => {
    const title = deriveTitle("a".repeat(100));
    expect(Array.from(title)).toHaveLength(60);
    expect(title.endsWith("…")).toBe(true);
  });

  it("keeps a message that is exactly 60 characters", () => {
    expect(deriveTitle("b".repeat(60))).toBe("b".repeat(60));
  });

  it("falls back when there is nothing to show", () => {
    expect(deriveTitle("   ")).toBe("New chat");
  });
});

describe("describeChatError", () => {
  it.each([
    {
      error: new ModelNotFoundError("model 'x' not found", "x"),
      code: "model_not_found",
      retry: false,
    },
    { error: new BackendOverloadedError("busy"), code: "backend_overloaded", retry: true },
    { error: new BackendUnavailableError("down"), code: "backend_unavailable", retry: true },
    { error: new JobTimeoutError("job-1", 1000), code: "job_timeout", retry: false },
    { error: new JobCancelledError("job-1", "stop"), code: "cancelled", retry: false },
    { error: new RequestAbortedError("aborted"), code: "cancelled", retry: false },
    { error: new QueueClosedError(), code: "shutting_down", retry: true },
    { error: new BackendProtocolError("bad json"), code: "backend_error", retry: true },
  ])("maps $code", ({ error, code, retry }) => {
    const info = describeChatError(error);
    expect(info.code).toBe(code);
    expect(info.retryable).toBe(retry);
  });

  it("hides the details of unexpected errors", () => {
    const info = describeChatError(new Error("password is hunter2"));
    expect(info.code).toBe("internal_error");
    expect(info.message).not.toContain("hunter2");
  });
});

describe("toChatHistory", () => {
  it("drops system prompts and empty assistant stubs, and never sends thinking back", () => {
    const history = toChatHistory([
      stored("system", "be brief"),
      stored("user", "hi"),
      stored("assistant", "", { thinking: "hmm" }),
      stored("assistant", "hello", { thinking: "reasoning" }),
      stored("tool", "42", { toolName: "calc" }),
    ]);
    expect(history).toEqual([
      { role: "user", content: "hi" },
      { role: "assistant", content: "hello" },
      { role: "tool", content: "42", toolName: "calc" },
    ]);
  });

  it("keeps an assistant turn that only contains tool calls", () => {
    const history = toChatHistory([
      stored("assistant", "", { toolCalls: [{ name: "calc", arguments: { a: 1 } }] }),
    ]);
    expect(history).toEqual([
      { role: "assistant", content: "", toolCalls: [{ name: "calc", arguments: { a: 1 } }] },
    ]);
  });
});
