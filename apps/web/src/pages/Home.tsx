import { useQuery } from "@tanstack/react-query";
import { apiGet } from "../lib/api";
import { getMonitor } from "../lib/monitor-api";
import { healthSchema, queueSchema } from "../lib/schemas";

const POLL_MS = 10_000;
const MONITOR_POLL_MS = 5_000;

function Dot({ ok }: { readonly ok: boolean }): React.ReactNode {
  return (
    <span
      aria-hidden="true"
      className={`inline-block h-2.5 w-2.5 rounded-full ${ok ? "bg-emerald-400" : "bg-red-500"}`}
    />
  );
}

function formatGb(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

function Monitor(): React.ReactNode {
  const monitor = useQuery({
    queryKey: ["monitor"],
    queryFn: getMonitor,
    refetchInterval: MONITOR_POLL_MS,
  });

  if (monitor.isPending) {
    return <p className="text-sm text-slate-400">Loading resource usage...</p>;
  }
  if (monitor.isError) {
    return <p className="text-sm text-red-300">Resource usage unavailable.</p>;
  }

  const { gpu, loaded, othersUsedMib } = monitor.data;
  const usedPercent =
    gpu === null ? 0 : Math.min(100, Math.round((gpu.usedMib / gpu.totalMib) * 100));

  return (
    <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-900 p-4">
      <h2 className="text-sm font-medium text-slate-300">Resources</h2>
      {gpu === null ? (
        <p className="text-sm text-slate-400">GPU information is not available.</p>
      ) : (
        <div className="space-y-1">
          <div className="flex items-center justify-between text-sm">
            <span>{gpu.name}</span>
            <span className="text-slate-400">
              {String(gpu.usedMib)} / {String(gpu.totalMib)} MiB
              {gpu.temperatureC === null || gpu.temperatureC === undefined
                ? ""
                : ` · ${String(gpu.temperatureC)} °C`}
            </span>
          </div>
          <div className="h-2 overflow-hidden rounded bg-slate-800">
            <div className="h-full bg-sky-500" style={{ width: `${String(usedPercent)}%` }} />
          </div>
          {othersUsedMib === null ? null : (
            <p className="text-xs text-slate-500">
              Used by other programs: {String(othersUsedMib)} MiB
            </p>
          )}
        </div>
      )}
      {loaded.length === 0 ? (
        <p className="text-sm text-slate-400">No model loaded.</p>
      ) : (
        <ul className="space-y-1">
          {loaded.map((model) => (
            <li key={model.name} className="flex items-center justify-between text-sm">
              <span className="truncate">{model.name}</span>
              <span
                className={model.gpuPercent >= 100 ? "text-emerald-300" : "text-amber-300"}
                title={`${formatGb(model.sizeVramBytes)} of ${formatGb(model.sizeBytes)} in VRAM`}
              >
                {model.gpuPercent >= 100
                  ? "100% GPU"
                  : `${String(model.gpuPercent)}% GPU / ${String(100 - model.gpuPercent)}% RAM`}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Home(): React.ReactNode {
  const health = useQuery({
    queryKey: ["health"],
    queryFn: () => apiGet("/health", healthSchema),
    refetchInterval: POLL_MS,
  });
  const queue = useQuery({
    queryKey: ["queue"],
    queryFn: () => apiGet("/api/queue", queueSchema),
    refetchInterval: POLL_MS,
  });

  return (
    <section className="max-w-xl space-y-4">
      <h1 className="text-xl font-semibold">Status</h1>
      <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-900 p-4">
        <div className="flex items-center gap-2">
          <Dot ok={health.isSuccess} />
          <span>Gateway</span>
          <span className="ml-auto text-sm text-slate-400">
            {health.isSuccess ? `v${health.data.version}` : "unreachable"}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Dot ok={queue.isSuccess} />
          <span>Inference queue</span>
          <span className="ml-auto text-sm text-slate-400">
            {queue.isSuccess
              ? `${queue.data.running}/${queue.data.concurrency} running, ${queue.data.queued} queued`
              : "unavailable"}
          </span>
        </div>
      </div>
      <Monitor />
    </section>
  );
}
