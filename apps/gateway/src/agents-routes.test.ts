import { afterEach, describe, expect, it } from "vitest";
import { setupDatabase, type SetupDatabaseResult } from "@hub/db";
import { createApp } from "./app.js";

let handle: SetupDatabaseResult | undefined;

afterEach(() => {
  handle?.close();
  handle = undefined;
});

function makeApp(): ReturnType<typeof createApp> {
  handle = setupDatabase({ dbPath: ":memory:" });
  return createApp({ agents: handle.storage.agents, userId: handle.seed.defaultUser.id });
}

function json(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

interface AgentBody {
  agent: { id: string; name: string; slug: string };
  version: { version: number; model: string; maxSteps: number } | null;
}

async function createAgent(app: ReturnType<typeof createApp>, name = "Helper"): Promise<AgentBody> {
  const res = await app.request("/api/agents", json("POST", { name, model: "qwen3:1.7b" }));
  expect(res.status).toBe(201);
  return (await res.json()) as AgentBody;
}

describe("agents routes", () => {
  it("creates an agent with version 1 and defaults", async () => {
    const created = await createAgent(makeApp());
    expect(created.agent.slug).toBe("helper");
    expect(created.version?.version).toBe(1);
    expect(created.version?.maxSteps).toBe(5);
  });

  it("ignores a userId sent by the client", async () => {
    const app = makeApp();
    const res = await app.request(
      "/api/agents",
      json("POST", { name: "X", model: "m", userId: "00000000-0000-4000-8000-000000000000" }),
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as { agent: { userId: string } };
    expect(body.agent.userId).toBe(handle?.seed.defaultUser.id);
  });

  it("lists and fetches agents", async () => {
    const app = makeApp();
    const created = await createAgent(app);
    const list = (await (await app.request("/api/agents")).json()) as AgentBody[];
    expect(list).toHaveLength(1);
    const one = await app.request(`/api/agents/${created.agent.id}`);
    expect(one.status).toBe(200);
  });

  it("creates a new version on update and lists versions newest first", async () => {
    const app = makeApp();
    const created = await createAgent(app);
    const res = await app.request(
      `/api/agents/${created.agent.id}`,
      json("PUT", { model: "llama3.2:1b" }),
    );
    expect(res.status).toBe(200);
    const updated = (await res.json()) as AgentBody;
    expect(updated.version?.version).toBe(2);
    const versions = (await (
      await app.request(`/api/agents/${created.agent.id}/versions`)
    ).json()) as { version: number }[];
    expect(versions.map((v) => v.version)).toEqual([2, 1]);
  });

  it("returns 400 for invalid input", async () => {
    const app = makeApp();
    const res = await app.request(
      "/api/agents",
      json("POST", { name: "X", model: "m", maxSteps: 0 }),
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("validation_failed");
  });

  it("returns 404 for an unknown agent and 400 for a malformed id", async () => {
    const app = makeApp();
    const missing = await app.request("/api/agents/00000000-0000-4000-8000-000000000000");
    expect(missing.status).toBe(404);
    expect(((await missing.json()) as { error: { code: string } }).error.code).toBe(
      "agent_not_found",
    );
    expect((await app.request("/api/agents/not-an-id")).status).toBe(400);
  });

  it("deletes an agent, then reports it missing", async () => {
    const app = makeApp();
    const created = await createAgent(app);
    const url = `/api/agents/${created.agent.id}`;
    expect((await app.request(url, { method: "DELETE" })).status).toBe(204);
    expect((await app.request(url, { method: "DELETE" })).status).toBe(404);
  });
});
