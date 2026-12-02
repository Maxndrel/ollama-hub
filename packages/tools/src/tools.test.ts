import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  ToolExecutionError,
  ToolRegistry,
  createCurrentTimeTool,
  createFetchUrlTool,
  createReadFileTool,
  defineTool,
  isPrivateAddress,
} from "./index.js";

const echo = defineTool({
  name: "echo",
  description: "Echo text.",
  permission: "read",
  parameters: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
  argsSchema: z.object({ text: z.string() }),
  execute: ({ text }) => Promise.resolve(text),
});

describe("ToolRegistry", () => {
  it("runs a tool and returns its output", async () => {
    const result = await new ToolRegistry([echo]).execute("echo", { text: "hi" });
    expect(result).toEqual({ ok: true, content: "hi" });
  });

  it("turns bad arguments into a message for the model", async () => {
    const result = await new ToolRegistry([echo]).execute("echo", { text: 5 });
    expect(result.ok).toBe(false);
    expect(result.content).toContain("Invalid arguments for echo");
    expect(result.content).toContain("text");
  });

  it("reports an unknown tool", async () => {
    const result = await new ToolRegistry([echo]).execute("nope", {});
    expect(result).toEqual({ ok: false, content: 'Unknown tool "nope".' });
  });

  it("truncates long output", async () => {
    const result = await new ToolRegistry([echo]).execute(
      "echo",
      { text: "x".repeat(50) },
      { maxOutputChars: 10 },
    );
    expect(result.ok).toBe(true);
    expect(result.content).toBe(`${"x".repeat(10)}\n[output truncated]`);
  });

  it("hides unexpected errors from the model but reports them to the host", async () => {
    const boom = defineTool({
      name: "boom",
      description: "Fails.",
      permission: "read",
      parameters: { type: "object" },
      argsSchema: z.object({}),
      execute: () => Promise.reject(new Error("secret path /etc/shadow")),
    });
    const onError = vi.fn();
    const result = await new ToolRegistry([boom]).execute("boom", {}, { onError });
    expect(result).toEqual({ ok: false, content: "The boom tool failed." });
    expect(onError).toHaveBeenCalledOnce();
  });

  it("rethrows when the run was aborted", async () => {
    const slow = defineTool({
      name: "slow",
      description: "Aborts.",
      permission: "read",
      parameters: { type: "object" },
      argsSchema: z.object({}),
      execute: () => Promise.reject(new Error("aborted")),
    });
    const controller = new AbortController();
    controller.abort();
    await expect(
      new ToolRegistry([slow]).execute("slow", {}, { signal: controller.signal }),
    ).rejects.toThrow("aborted");
  });

  it("rejects duplicate names and lists unknown ones", () => {
    expect(() => new ToolRegistry([echo, echo])).toThrow("Duplicate tool name");
    const registry = new ToolRegistry([echo]);
    expect(registry.unknownNames(["echo", "typo"])).toEqual(["typo"]);
    expect(registry.definitions(["echo", "typo"]).map((d) => d.name)).toEqual(["echo"]);
  });
});

describe("current_time", () => {
  const tool = createCurrentTimeTool({ now: () => new Date("2026-12-02T10:00:00Z") });
  const registry = new ToolRegistry([tool]);

  it("returns UTC by default", async () => {
    const result = await registry.execute("current_time", {});
    expect(result.content).toBe("2026-12-02T10:00:00.000Z (UTC)");
  });

  it("formats a time zone", async () => {
    const result = await registry.execute("current_time", { timeZone: "Europe/Berlin" });
    expect(result.ok).toBe(true);
    expect(result.content).toContain("11:00");
  });

  it("rejects an unknown time zone", async () => {
    const result = await registry.execute("current_time", { timeZone: "Mars/Base" });
    expect(result).toEqual({ ok: false, content: 'Unknown time zone "Mars/Base".' });
  });
});

describe("read_file", () => {
  let base = "";
  let root = "";

  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), "hub-tools-"));
    root = join(base, "sandbox");
    mkdirSync(join(root, "sub"), { recursive: true });
    writeFileSync(join(root, "a.txt"), "hello");
    writeFileSync(join(root, "sub", "b.txt"), "nested");
    writeFileSync(join(root, "bin.dat"), Buffer.from([1, 0, 2]));
    writeFileSync(join(base, "secret.txt"), "top secret");
    symlinkSync(join(base, "secret.txt"), join(root, "link.txt"));
  });

  afterEach(() => {
    rmSync(base, { recursive: true, force: true });
  });

  it("reads files, including nested ones", async () => {
    const registry = new ToolRegistry([createReadFileTool({ root })]);
    expect((await registry.execute("read_file", { path: "a.txt" })).content).toBe("hello");
    expect((await registry.execute("read_file", { path: "sub/b.txt" })).content).toBe("nested");
  });

  it("blocks traversal, absolute paths and symlink escapes", async () => {
    const registry = new ToolRegistry([createReadFileTool({ root })]);
    for (const path of ["../secret.txt", join(base, "secret.txt"), "link.txt"]) {
      const result = await registry.execute("read_file", { path });
      expect(result.ok).toBe(false);
      expect(result.content).not.toContain("top secret");
    }
  });

  it("reports missing, binary and directory targets", async () => {
    const registry = new ToolRegistry([createReadFileTool({ root })]);
    expect((await registry.execute("read_file", { path: "missing.txt" })).content).toBe(
      "File not found.",
    );
    expect((await registry.execute("read_file", { path: "bin.dat" })).content).toContain("binary");
    expect((await registry.execute("read_file", { path: "sub" })).content).toContain(
      "not a regular file",
    );
  });

  it("truncates large files", async () => {
    const registry = new ToolRegistry([createReadFileTool({ root, maxBytes: 3 })]);
    const result = await registry.execute("read_file", { path: "a.txt" });
    expect(result.content).toBe("hel\n[file truncated at 3 bytes]");
  });

  it("fails cleanly when the sandbox folder is missing", async () => {
    const registry = new ToolRegistry([createReadFileTool({ root: join(base, "nope") })]);
    const result = await registry.execute("read_file", { path: "a.txt" });
    expect(result.content).toBe("The sandbox folder is not available.");
  });
});

describe("isPrivateAddress", () => {
  it("flags private and special ranges", () => {
    for (const address of [
      "127.0.0.1",
      "10.1.2.3",
      "172.16.0.1",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "::1",
      "fe80::1",
      "fd00::1",
      "::ffff:127.0.0.1",
      "not-an-ip",
    ]) {
      expect(isPrivateAddress(address), address).toBe(true);
    }
  });

  it("allows public addresses", () => {
    for (const address of ["8.8.8.8", "93.184.216.34", "172.32.0.1", "2606:4700:4700::1111"]) {
      expect(isPrivateAddress(address), address).toBe(false);
    }
  });
});

describe("fetch_url", () => {
  const publicLookup = (): Promise<readonly string[]> => Promise.resolve(["93.184.216.34"]);

  function text(body: string, init: ResponseInit = {}): Response {
    return new Response(body, {
      status: 200,
      headers: { "content-type": "text/plain" },
      ...init,
    });
  }

  function run(
    fetchImpl: typeof fetch,
    url: string,
    lookup: (host: string) => Promise<readonly string[]> = publicLookup,
    maxBytes?: number,
  ): ReturnType<ToolRegistry["execute"]> {
    const tool = createFetchUrlTool({ fetchImpl, lookup, maxBytes });
    return new ToolRegistry([tool]).execute("fetch_url", { url });
  }

  it("returns the page text", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(text("hello")));
    const result = await run(fetchImpl, "https://example.com/");
    expect(result).toEqual({ ok: true, content: "hello" });
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("blocks private literals and hosts that resolve to private addresses", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(text("x")));
    expect((await run(fetchImpl, "http://127.0.0.1:11434/")).ok).toBe(false);
    expect((await run(fetchImpl, "http://localhost/")).ok).toBe(false);
    expect((await run(fetchImpl, "http://[::1]/")).ok).toBe(false);
    const internal = await run(fetchImpl, "http://internal.test/", () =>
      Promise.resolve(["10.0.0.5"]),
    );
    expect(internal.content).toBe("That address is not allowed.");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("re-checks every redirect hop", async () => {
    const lookup = (host: string): Promise<readonly string[]> =>
      Promise.resolve(host === "internal.test" ? ["10.0.0.5"] : ["93.184.216.34"]);
    const fetchImpl = vi.fn(() =>
      Promise.resolve(
        new Response(null, { status: 302, headers: { location: "http://internal.test/" } }),
      ),
    );
    const result = await run(fetchImpl, "https://example.com/", lookup);
    expect(result.ok).toBe(false);
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("follows a safe redirect", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 301, headers: { location: "/final" } }))
      .mockResolvedValueOnce(text("done"));
    const result = await run(fetchImpl, "https://example.com/start");
    expect(result.content).toBe("done");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("stops after too many redirects", async () => {
    const fetchImpl = vi.fn(() =>
      Promise.resolve(new Response(null, { status: 302, headers: { location: "/again" } })),
    );
    const result = await run(fetchImpl, "https://example.com/");
    expect(result.content).toBe("Too many redirects.");
  });

  it("rejects non-http schemes, credentials and bad content types", async () => {
    const fetchImpl = vi.fn(() =>
      Promise.resolve(text("x", { headers: { "content-type": "image/png" } })),
    );
    expect((await run(fetchImpl, "file:///etc/passwd")).content).toContain("Only http");
    expect((await run(fetchImpl, "https://user:pw@example.com/")).content).toContain("credentials");
    expect((await run(fetchImpl, "https://example.com/pic")).content).toContain(
      "Unsupported content type",
    );
  });

  it("reports HTTP errors and truncates big bodies", async () => {
    const missing = vi.fn(() => Promise.resolve(text("no", { status: 404 })));
    expect((await run(missing, "https://example.com/")).content).toContain("HTTP 404");
    const big = vi.fn(() => Promise.resolve(text("abcdefghij")));
    const result = await run(big, "https://example.com/", publicLookup, 4);
    expect(result.content).toBe("abcd\n[download truncated at 4 bytes]");
  });

  it("maps network failures to a safe message", async () => {
    const fetchImpl = vi.fn(() => Promise.reject(new Error("ECONNRESET 10.0.0.9")));
    const result = await run(fetchImpl, "https://example.com/");
    expect(result.content).toBe("The request failed or timed out.");
  });
});

describe("error classes", () => {
  it("keep distinct kinds", () => {
    expect(new ToolExecutionError("x").kind).toBe("tool_execution");
  });
});
