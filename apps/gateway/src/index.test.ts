import { describe, expect, it } from "vitest";
import { EnvValidationError, GATEWAY_VERSION, createApp, parseGatewayEnv } from "./index.js";

describe("@hub/gateway", () => {
  it("returns health status and version on GET /health", async () => {
    const app = createApp();
    const response = await app.request("/health");
    expect(response.status).toBe(200);
    const body: unknown = await response.json();
    expect(body).toEqual({ status: "ok", version: GATEWAY_VERSION });
  });

  it("defaults GATEWAY_PORT to 8787 and rejects invalid ports", () => {
    expect(parseGatewayEnv({})).toEqual({ GATEWAY_PORT: 8787 });
    expect(() => parseGatewayEnv({ GATEWAY_PORT: "99999" })).toThrow(EnvValidationError);
  });
});
