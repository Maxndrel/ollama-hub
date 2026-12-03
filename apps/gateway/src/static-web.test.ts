import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./app.js";

describe("serving the built web app", () => {
  let dir = "";

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "hub-web-"));
    mkdirSync(join(dir, "assets"));
    writeFileSync(join(dir, "index.html"), "<!doctype html><title>hub</title>");
    writeFileSync(join(dir, "assets", "app.js"), "console.log('hub');");
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const build = () => createApp({ webRoot: dir, checkDb: () => true });

  it("serves index.html at the root", async () => {
    const res = await build().request("/");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(await res.text()).toContain("<title>hub</title>");
  });

  it("falls back to index.html for page routes", async () => {
    const res = await build().request("/runs/abc");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("<title>hub</title>");
  });

  it("serves built assets", async () => {
    const res = await build().request("/assets/app.js");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("console.log");
  });

  it("returns 404 for a missing file instead of index.html", async () => {
    const res = await build().request("/assets/missing.js");
    expect(res.status).toBe(404);
  });

  it("keeps API 404s as JSON and /health working", async () => {
    const app = build();
    const missing = await app.request("/api/nothing");
    expect(missing.status).toBe(404);
    expect(missing.headers.get("content-type")).toContain("application/json");
    const health = await app.request("/health");
    expect(health.status).toBe(200);
  });

  it("serves only the API when webRoot is not set", async () => {
    const res = await createApp({ checkDb: () => true }).request("/");
    expect(res.status).toBe(404);
  });
});
