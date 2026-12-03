import { useQuery } from "@tanstack/react-query";
import { apiGet } from "../lib/api";
import { describeLane, type LaneTone } from "../lib/lane";
import { getMonitor } from "../lib/monitor-api";
import { queueSchema } from "../lib/schemas";
import { useGatewayStatus } from "../lib/useGatewayStatus";

const SURFACE: Record<LaneTone, string> = {
  ok: "bg-ink/90",
  busy: "bg-ink/90",
  unknown: "bg-ink/90",
  warn: "bg-honey-wash",
  down: "bg-flare-wash",
};

const DOT: Record<LaneTone, string> = {
  ok: "bg-mint",
  busy: "bg-orchid motion-safe:animate-pulse",
  unknown: "bg-slate-500",
  warn: "bg-honey",
  down: "bg-flare",
};

function gigabytes(mib: number): string {
  return (mib / 1024).toFixed(1);
}

/** The top bar on every page: what the machine's single inference lane is doing. */
export function LaneStrip(): React.ReactNode {
  const gateway = useGatewayStatus();
  const reachable = gateway === "ok" || gateway === "degraded";

  const queue = useQuery({
    queryKey: ["queue"],
    queryFn: () => apiGet("/api/queue", queueSchema),
    refetchInterval: 4_000,
    enabled: reachable,
  });
  const monitor = useQuery({
    queryKey: ["monitor"],
    queryFn: getMonitor,
    refetchInterval: 5_000,
    enabled: reachable,
  });

  const lane = describeLane({
    gateway,
    running: queue.data?.running ?? 0,
    queued: queue.data?.queued ?? 0,
    model: monitor.data?.loaded.at(0)?.name,
  });

  const gpu = reachable ? (monitor.data?.gpu ?? null) : null;
  const percent =
    gpu === null || gpu.totalMib === 0
      ? 0
      : Math.min(100, Math.round((gpu.usedMib / gpu.totalMib) * 100));

  return (
    <header
      className={`lane-in sticky top-0 z-20 flex items-center gap-3 border-b border-rule px-4 py-2.5 backdrop-blur md:px-8 ${SURFACE[lane.tone]}`}
    >
      <span className="text-base font-semibold md:hidden">Ollama Hub</span>
      <div role="status" className="flex min-w-0 flex-1 items-center gap-2.5">
        <span aria-hidden="true" className={`h-2.5 w-2.5 shrink-0 rounded-full ${DOT[lane.tone]}`} />
        <p className="line-clamp-2 min-w-0 text-sm leading-tight text-slate-200" title={lane.label}>
          {lane.label}
        </p>
      </div>
      {gpu === null ? null : (
        <div className="flex shrink-0 items-center gap-2">
          <div
            role="meter"
            aria-label="GPU memory in use"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            className="h-1.5 w-14 overflow-hidden rounded-full bg-rule sm:w-28"
          >
            <div
              className={`h-full rounded-full ${percent >= 90 ? "bg-honey" : "bg-orchid"}`}
              style={{ width: `${String(percent)}%` }}
            />
          </div>
          <span className="hidden text-xs text-slate-400 sm:inline">
            {gigabytes(gpu.usedMib)} / {gigabytes(gpu.totalMib)} GB
          </span>
        </div>
      )}
    </header>
  );
}
