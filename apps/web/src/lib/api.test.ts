// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ApiError, apiGet, getToken, setToken, setUnauthorizedHandler } from "./api";

const okSchema = z.object({ ok: z.boolean() });

function respond(status: number, body: unknown): void {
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

describe("apiGet", () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setUnauthorizedHandler(() => undefined);
  });

  it("sends the stored token as a bearer header", async () => {
    setToken("abc");
    respond(200, { ok: true });

    await apiGet("/api/x", okSchema);

    const init = vi.mocked(fetch).mock.calls[0]?.[1];
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer abc");
  });

  it("clears the token and notifies on a 401", async () => {
    setToken("stale");
    const handler = vi.fn();
    setUnauthorizedHandler(handler);
    respond(401, { error: { code: "unauthorized", message: "Nope", requestId: "r1" } });

    await expect(apiGet("/api/x", okSchema)).rejects.toMatchObject({
      status: 401,
      code: "unauthorized",
    });
    expect(getToken()).toBeNull();
    expect(handler).toHaveBeenCalledOnce();
  });

  it("does not trigger the global logout for a login attempt", async () => {
    const handler = vi.fn();
    setUnauthorizedHandler(handler);
    respond(401, { error: { code: "unauthorized", message: "Nope", requestId: "r1" } });

    await expect(apiGet("/api/x", okSchema, "typed-token")).rejects.toBeInstanceOf(ApiError);
    expect(handler).not.toHaveBeenCalled();
  });

  it("rejects a body that does not match the schema", async () => {
    respond(200, { ok: "yes" });
    await expect(apiGet("/api/x", okSchema)).rejects.toThrow();
  });
});
