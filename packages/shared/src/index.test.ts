import { describe, expect, it } from "vitest";
import {
  SHARED_VERSION,
  agentSchema,
  agentVersionSchema,
  conversationSchema,
  isLocalhostUrl,
  messageSchema,
  nodeSchema,
  runSchema,
  runStepSchema,
  userSchema,
} from "./index.js";

const SAMPLE_UUID = "550e8400-e29b-41d4-a716-446655440000";
const SAMPLE_UUID_2 = "550e8400-e29b-41d4-a716-446655440001";
const NOW = 1_700_000_000_000;

describe("@hub/shared", () => {
  it("exports the package version", () => {
    expect(SHARED_VERSION).toBe("0.1.0");
  });

  it("validates core entity schemas", () => {
    expect(userSchema.parse({ id: SAMPLE_UUID, name: "default", createdAt: NOW })).toEqual({
      id: SAMPLE_UUID,
      name: "default",
      createdAt: NOW,
    });

    expect(
      nodeSchema.parse({
        id: SAMPLE_UUID,
        name: "local",
        baseUrl: "http://127.0.0.1:11434",
        backendType: "ollama",
        capacity: { vramMb: 2048, maxContext: 4096, maxParallel: 1 },
        enabled: true,
        createdAt: NOW,
      }).name,
    ).toBe("local");

    expect(
      conversationSchema.parse({
        id: SAMPLE_UUID,
        userId: SAMPLE_UUID_2,
        title: "Chat",
        model: "qwen3:1.7b",
        agentId: null,
        createdAt: NOW,
        updatedAt: NOW,
      }).agentId,
    ).toBeNull();

    expect(
      messageSchema.parse({
        id: SAMPLE_UUID,
        conversationId: SAMPLE_UUID_2,
        role: "assistant",
        content: "Hi",
        thinking: null,
        toolCalls: [{ name: "clock", arguments: { tz: "UTC" } }],
        toolName: null,
        metrics: { promptTokens: 10, completionTokens: 5, durationMs: 250 },
        createdAt: NOW,
      }).role,
    ).toBe("assistant");

    expect(
      agentSchema.parse({
        id: SAMPLE_UUID,
        userId: SAMPLE_UUID_2,
        name: "Helper",
        slug: "helper",
        currentVersionId: null,
        createdAt: NOW,
      }).slug,
    ).toBe("helper");

    expect(
      agentVersionSchema.parse({
        id: SAMPLE_UUID,
        agentId: SAMPLE_UUID_2,
        version: 1,
        model: "qwen3:1.7b",
        systemPrompt: "Be concise.",
        params: { temperature: 0.2, numCtx: 4096 },
        tools: ["read_file"],
        maxSteps: 4,
        createdAt: NOW,
      }).maxSteps,
    ).toBe(4);

    expect(
      runSchema.parse({
        id: SAMPLE_UUID,
        agentVersionId: SAMPLE_UUID_2,
        conversationId: null,
        nodeId: null,
        status: "queued",
        priority: 0,
        input: "hello",
        output: null,
        error: null,
        metrics: null,
        createdAt: NOW,
        startedAt: null,
        finishedAt: null,
      }).status,
    ).toBe("queued");

    expect(
      runStepSchema.parse({
        id: SAMPLE_UUID,
        runId: SAMPLE_UUID_2,
        idx: 0,
        type: "model",
        payload: { tokens: 12 },
        durationMs: 120,
        createdAt: NOW,
      }).idx,
    ).toBe(0);
  });

  it("enforces localhost URLs for Ollama nodes", () => {
    expect(isLocalhostUrl("http://127.0.0.1:11434")).toBe(true);
    expect(isLocalhostUrl("http://localhost:11434")).toBe(true);
    expect(isLocalhostUrl("http://192.168.1.50:11434")).toBe(false);
    expect(isLocalhostUrl("https://example.com")).toBe(false);
    expect(() =>
      nodeSchema.parse({
        id: SAMPLE_UUID,
        name: "remote",
        baseUrl: "http://192.168.1.10:11434",
        backendType: "ollama",
        capacity: { vramMb: 2048, maxContext: 4096, maxParallel: 1 },
        enabled: true,
        createdAt: NOW,
      }),
    ).toThrow();
  });
});
