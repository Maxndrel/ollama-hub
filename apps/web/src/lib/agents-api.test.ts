import { afterEach, describe, expect, it, vi } from "vitest";
import { createAgent, updateAgent } from "./agents-api";

const entry = {
  agent: { id: "a", name: "N", slug: "n", currentVersionId: "v", createdAt: 1 },
  version: {
    id: "v",
    agentId: "a",
    version: 1,
    model: "m",
    systemPrompt: "",
    params: {},
    tools: [],
    maxSteps: 5,
    createdAt: 1,
  },
};
const input = { name: "N", model: "m", systemPrompt: "", maxSteps: 5, tools: ["current_time"] };

function stub(status: number, body: unknown): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    ),
  );
}

describe("agents api", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("creates with POST and parses the reply", async () => {
    stub(201, entry);
    const created = await createAgent(input);
    expect(created.agent.slug).toBe("n");
    const init = vi.mocked(fetch).mock.calls[0]?.[1];
    expect(init?.method).toBe("POST");
    const sent = init?.body;
    expect(typeof sent).toBe("string");
    expect(JSON.parse(typeof sent === "string" ? sent : "null")).toEqual(input);
  });

  it("updates with PUT", async () => {
    stub(200, entry);
    await updateAgent("a", input);
    const call = vi.mocked(fetch).mock.calls[0];
    expect(call?.[0]).toBe("/api/agents/a");
    expect(call?.[1]?.method).toBe("PUT");
  });

  it("surfaces the server's error code", async () => {
    stub(404, { error: { code: "agent_not_found", message: "Agent not found" } });
    await expect(updateAgent("a", input)).rejects.toMatchObject({ code: "agent_not_found" });
  });
});
