import { useEffect, useState } from "react";

export type GatewayStatus = "unknown" | "ok" | "degraded" | "unreachable";

export const POLL_INTERVAL_MS = 10_000;
const TIMEOUT_MS = 5_000;

/**
 * One probe of /health (no token needed).
 * - 200 with status "degraded" or a 503: the gateway answered but reports a problem.
 * - Network error, timeout, or any other non-OK response (the Vite proxy
 *   returns 500 and reverse proxies return 502/504 when the gateway is down): unreachable.
 */
export async function probeGateway(): Promise<Exclude<GatewayStatus, "unknown">> {
  const controller = new AbortController();
  const timer = setTimeout(() => { controller.abort(); }, TIMEOUT_MS);
  try {
    const res = await fetch("/health", { cache: "no-store", signal: controller.signal });
    if (res.status === 503) return "degraded";
    if (!res.ok) return "unreachable";
    try {
      const body = (await res.json()) as { status?: unknown };
      return body.status === "degraded" ? "degraded" : "ok";
    } catch {
      return "ok";
    }
  } catch {
    return "unreachable";
  } finally {
    clearTimeout(timer);
  }
}

export function useGatewayStatus(): GatewayStatus {
  const [status, setStatus] = useState<GatewayStatus>("unknown");

  useEffect(() => {
    let cancelled = false;
    let inFlight = false;

    const check = async (): Promise<void> => {
      if (inFlight) return;
      inFlight = true;
      const next = await probeGateway();
      inFlight = false;
      if (!cancelled) setStatus(next);
    };

    // Skip polling while the tab is hidden; recheck as soon as it is visible again.
    const tick = (): void => {
      if (!document.hidden) void check();
    };

    void check();
    const id = setInterval(tick, POLL_INTERVAL_MS);
    window.addEventListener("online", tick);
    window.addEventListener("offline", tick);
    document.addEventListener("visibilitychange", tick);

    return () => {
      cancelled = true;
      clearInterval(id);
      window.removeEventListener("online", tick);
      window.removeEventListener("offline", tick);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);

  return status;
}
