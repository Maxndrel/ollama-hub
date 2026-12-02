import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  BackendOverloadedError,
  BackendUnavailableError,
  ModelNotFoundError,
  type ModelBackend,
} from "@hub/core";
import { pingDatabase, setupDatabase, type SetupDatabaseResult } from "@hub/db";
import {
  ConfigError,
  EnvValidationError,
  GATEWAY_VERSION,
  createApp,
  createLogger,
  parseGatewayEnv,
  requireAuthToken,
} from "./index.js";

const TOKEN = "test-token-0123456789abcdef";
const authHeader = { Authorization: `Bearer ${TOKEN}` };
const errorEnvelope = z.object({
  error: z.object({ code: z.string(), message: z.string(), requestId: z.string() }),
});

function fakeBackend(overrides: Partial<ModelBackend> = {}): ModelBackend {
  return {
    health: () => Promise.resolve({ ok: true, version: "0.0.0-test" }),
    listModels: () => Promise.resolve([]),
    listRunning: () => Promise.resolve([]),
    showModel: () => Promise.reject(new Error("showModel is not used in this test")),
    chat: () => {
      throw new Error("chat is not used in this test");
    },
    pullModel: () => {
      throw new Error("pullModel is not used in this test");
    },
    deleteModel: () => Promise.resolve(),
    ...overrides,
  };
}

describe("@hub/gateway", () => {
  const handles: SetupDatabaseResult[] = [];

  afterEach(() => {
    while (handles.length > 0) {
      handles.pop()?.close();
    }
  });

  it("returns health status, version, and db status on GET /health", async () => {
    const db = setupDatabase({ dbPath: ":memory:", ollamaUrl: "http://127.0.0.1:11434" });
    handles.push(db);

    const app = createApp({ checkDb: () => pingDatabase(db.sqlite) });
    const response = await app.request("/health");
    expect(response.status).toBe(200);
    const body: unknown = await response.json();
    expect(body).toEqual({ status: "ok", version: GATEWAY_VERSION, db: "ok" });
  });

  it("returns 503 when database health check fails", async () => {
    const app = createApp({ checkDb: () => false });
    const response = await app.request("/health");
    expect(response.status).toBe(503);
    const body: unknown = await response.json();
    expect(body).toEqual({ status: "error", version: GATEWAY_VERSION, db: "error" });
  });

  it("accepts a valid time zone and rejects an unknown one", () => {
    expect(parseGatewayEnv({ HUB_TIME_ZONE: "Africa/Lagos" }).HUB_TIME_ZONE).toBe("Africa/Lagos");
    expect(() => parseGatewayEnv({ HUB_TIME_ZONE: "Mars/Base" })).toThrow();
  });

  it("applies env defaults and rejects invalid values", () => {
    expect(parseGatewayEnv({})).toEqual({
      APPROVAL_TIMEOUT_MS: 120000,
      GATEWAY_PORT: 8787,
      DB_PATH: "./data/hub.db",
      OLLAMA_URL: "http://127.0.0.1:11434",
      OLLAMA_TIMEOUT_MS: 15_000,
      DEFAULT_MODEL: "qwen3:1.7b",
      NUM_CTX: 4096,
      REPLY_RESERVE: 1024,
      QUEUE_MAX: 16,
      JOB_TIMEOUT_MS: 300_000,
      MAX_BODY_BYTES: 65_536,
      CHAT_RATE_BURST: 20,
      CHAT_RATE_PER_MINUTE: 30,
      TOOLS_SANDBOX_DIR: "./data/sandbox",
      LOG_LEVEL: "info",
      CORS_ORIGINS: ["http://localhost:5173", "http://127.0.0.1:5173"],
    });
    expect(() => parseGatewayEnv({ GATEWAY_PORT: "99999" })).toThrow(EnvValidationError);
    expect(() => parseGatewayEnv({ OLLAMA_URL: "http://10.0.0.5:11434" })).toThrow(
      EnvValidationError,
    );
    expect(() => parseGatewayEnv({ AUTH_TOKEN: "short" })).toThrow(EnvValidationError);
  });

  it("parses CORS origins and strips trailing slashes", () => {
    const env = parseGatewayEnv({ CORS_ORIGINS: "https://a.example/, https://b.example" });
    expect(env.CORS_ORIGINS).toEqual(["https://a.example", "https://b.example"]);
    expect(parseGatewayEnv({ CORS_ORIGINS: "" }).CORS_ORIGINS).toEqual([]);
  });

  it("requires an auth token to start the server", () => {
    expect(() => requireAuthToken(parseGatewayEnv({}))).toThrow(ConfigError);
    expect(() => requireAuthToken(parseGatewayEnv({ AUTH_TOKEN: "" }))).toThrow(ConfigError);
    expect(requireAuthToken(parseGatewayEnv({ AUTH_TOKEN: TOKEN }))).toBe(TOKEN);
  });

  it("rejects /api requests without a valid bearer token", async () => {
    const app = createApp({ checkDb: () => true, authToken: TOKEN, backend: fakeBackend() });

    const missing = await app.request("/api/status");
    expect(missing.status).toBe(401);
    expect(missing.headers.get("www-authenticate")).toContain("Bearer");

    const wrong = await app.request("/api/status", { headers: { Authorization: "Bearer nope" } });
    expect(wrong.status).toBe(401);

    const wrongScheme = await app.request("/api/status", {
      headers: { Authorization: `Basic ${TOKEN}` },
    });
    expect(wrongScheme.status).toBe(401);

    const ok = await app.request("/api/status", { headers: authHeader });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("no-store");
    const body: unknown = await ok.json();
    expect(body).toEqual({
      version: GATEWAY_VERSION,
      db: "ok",
      ollama: { ok: true, version: "0.0.0-test", running: [] },
    });
  });

  it("keeps /health public and reports a degraded state when Ollama is down", async () => {
    const down = fakeBackend({ health: () => Promise.resolve({ ok: false }) });
    const degraded = createApp({ checkDb: () => true, authToken: TOKEN, backend: down });
    const degradedResponse = await degraded.request("/health");
    expect(degradedResponse.status).toBe(200);
    const degradedBody: unknown = await degradedResponse.json();
    expect(degradedBody).toEqual({
      status: "degraded",
      version: GATEWAY_VERSION,
      db: "ok",
      ollama: "error",
    });

    const healthy = createApp({ checkDb: () => true, authToken: TOKEN, backend: fakeBackend() });
    const healthyBody: unknown = await (await healthy.request("/health")).json();
    expect(healthyBody).toEqual({
      status: "ok",
      version: GATEWAY_VERSION,
      db: "ok",
      ollama: "ok",
    });
  });

  it.each([
    {
      name: "a missing model",
      error: new ModelNotFoundError("model 'x' not found", "x"),
      status: 404,
      code: "model_not_found",
    },
    {
      name: "a full queue",
      error: new BackendOverloadedError("busy"),
      status: 503,
      code: "backend_overloaded",
    },
    {
      name: "an unreachable server",
      error: new BackendUnavailableError("down"),
      status: 503,
      code: "backend_unavailable",
    },
    {
      name: "an unexpected failure",
      error: new Error("database password is hunter2"),
      status: 500,
      code: "internal_error",
    },
  ])("maps $name to HTTP $status without leaking details", async ({ error, status, code }) => {
    const app = createApp({ checkDb: () => true });
    app.get("/api/boom", () => {
      throw error;
    });

    const response = await app.request("/api/boom");
    expect(response.status).toBe(status);
    const raw: unknown = await response.json();
    const body = errorEnvelope.parse(raw);
    expect(body.error.code).toBe(code);
    expect(body.error.requestId).toBe(response.headers.get("x-request-id"));
    expect(JSON.stringify(raw)).not.toContain("hunter2");
  });

  it("sets Retry-After when the model server is overloaded", async () => {
    const app = createApp({ checkDb: () => true });
    app.get("/api/busy", () => {
      throw new BackendOverloadedError("busy");
    });
    const response = await app.request("/api/busy");
    expect(response.headers.get("retry-after")).toBe("5");
  });

  it("returns a JSON 404 for unknown routes", async () => {
    const app = createApp({ checkDb: () => true });
    const response = await app.request("/nope");
    expect(response.status).toBe(404);
    const body = errorEnvelope.parse(await response.json());
    expect(body.error.code).toBe("not_found");
  });

  it("answers CORS preflight only for configured origins", async () => {
    const app = createApp({
      checkDb: () => true,
      authToken: TOKEN,
      corsOrigins: ["http://localhost:5173"],
    });
    const preflightHeaders = {
      "Access-Control-Request-Method": "GET",
      "Access-Control-Request-Headers": "authorization",
    };

    const allowed = await app.request("/api/status", {
      method: "OPTIONS",
      headers: { Origin: "http://localhost:5173", ...preflightHeaders },
    });
    expect(allowed.status).toBe(204);
    expect(allowed.headers.get("access-control-allow-origin")).toBe("http://localhost:5173");

    const evil = await app.request("/api/status", {
      method: "OPTIONS",
      headers: { Origin: "http://evil.example", ...preflightHeaders },
    });
    expect(evil.headers.get("access-control-allow-origin")).not.toBe("http://evil.example");
  });

  it("adds a request id and only trusts well-formed incoming ids", async () => {
    const app = createApp({ checkDb: () => true });

    const generated = await app.request("/health");
    expect(generated.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);

    const kept = await app.request("/health", { headers: { "X-Request-Id": "trace_12345678" } });
    expect(kept.headers.get("x-request-id")).toBe("trace_12345678");

    const replaced = await app.request("/health", { headers: { "X-Request-Id": "bad id!" } });
    expect(replaced.headers.get("x-request-id")).not.toBe("bad id!");
  });

  it("filters log lines below the configured level", () => {
    const lines: string[] = [];
    const logger = createLogger("warn", (line) => lines.push(line));
    logger.info("hidden");
    logger.error("shown", { requestId: "abc" });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('"msg":"shown"');
  });
});
