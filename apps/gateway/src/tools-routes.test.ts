import { afterEach, describe, expect, it } from "vitest";
import { setupDatabase, type SetupDatabaseResult } from "@hub/db";
import { ToolRegistry, createCurrentTimeTool } from "@hub/tools";
import { createApp } from "./app.js";

let handle: SetupDatabaseResult | undefined;

afterEach(() => {
  handle?.close();
  handle = undefined;
});

function makeApp(): ReturnType<typeof createApp> {
  handle = setupDatabase({ dbPath: ":memory:" });
  return createApp({
    agents: handle.storage.agents,
    userId: handle.seed.defaultUser.id,
    tools: new ToolRegistry([createCurrentTimeTool()]),
  });
}

function json(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

interface ErrorBody {
  error: { code: string; message: string };
}

describe("tools routes", () => {
  it("lists tools without their JSON schema", async () => {
    const res = await makeApp().request("/api/tools");
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>[];
    expect(body).toHaveLength(1);
    expect(body[0]).toMatchObject({ name: "current_time", permission: "read" });
    expect(body[0]).not.toHaveProperty("parameters");
  });

  it("accepts a known tool when creating an agent", async () => {
    const res = await makeApp().request(
      "/api/agents",
      json("POST", { name: "T", model: "m", tools: ["current_time"] }),
    );
    expect(res.status).toBe(201);
  });

  it("rejects an unknown tool on create with the offending name", async () => {
    const res = await makeApp().request(
      "/api/agents",
      json("POST", { name: "T", model: "m", tools: ["current_tiem"] }),
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as ErrorBody;
    expect(body.error.code).toBe("unknown_tool");
    expect(body.error.message).toContain("current_tiem");
  });

  it("rejects an unknown tool on update, but not when tools are not sent", async () => {
    const app = makeApp();
    const created = (await (
      await app.request("/api/agents", json("POST", { name: "T", model: "m" }))
    ).json()) as { agent: { id: string } };
    const url = `/api/agents/${created.agent.id}`;
    expect((await app.request(url, json("PUT", { tools: ["nope"] }))).status).toBe(400);
    expect((await app.request(url, json("PUT", { name: "Renamed" }))).status).toBe(200);
  });
});
