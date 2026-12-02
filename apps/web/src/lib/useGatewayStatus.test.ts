// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POLL_INTERVAL_MS, useGatewayStatus } from "./useGatewayStatus";

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status });

const advance = (ms: number): Promise<void> =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

function setHidden(value: boolean): void {
  Object.defineProperty(document, "hidden", { configurable: true, value });
}

describe("useGatewayStatus", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    setHidden(false);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    setHidden(false);
  });

  it("reports ok when /health is healthy", async () => {
    fetchMock.mockResolvedValue(json(200, { status: "ok" }));
    const { result } = renderHook(() => useGatewayStatus());
    expect(result.current).toBe("unknown");
    await advance(0);
    expect(result.current).toBe("ok");
  });

  it("reports degraded on 503", async () => {
    fetchMock.mockResolvedValue(json(503, { status: "degraded" }));
    const { result } = renderHook(() => useGatewayStatus());
    await advance(0);
    expect(result.current).toBe("degraded");
  });

  it("reports unreachable on network failure, then recovers on the next poll", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    fetchMock.mockResolvedValue(json(200, { status: "ok" }));
    const { result } = renderHook(() => useGatewayStatus());
    await advance(0);
    expect(result.current).toBe("unreachable");
    await advance(POLL_INTERVAL_MS);
    expect(result.current).toBe("ok");
  });

  it("treats a proxy 500/502 as unreachable", async () => {
    fetchMock.mockResolvedValue(new Response("", { status: 502 }));
    const { result } = renderHook(() => useGatewayStatus());
    await advance(0);
    expect(result.current).toBe("unreachable");
  });

  it("does not poll while the tab is hidden", async () => {
    fetchMock.mockResolvedValue(json(200, { status: "ok" }));
    renderHook(() => useGatewayStatus());
    await advance(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    setHidden(true);
    await advance(POLL_INTERVAL_MS * 3);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rechecks immediately on the online event", async () => {
    fetchMock.mockResolvedValue(json(200, { status: "ok" }));
    renderHook(() => useGatewayStatus());
    await advance(0);
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    await advance(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
