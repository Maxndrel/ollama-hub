import { useQuery } from "@tanstack/react-query";
import { apiGet } from "../lib/api";
import { healthSchema, queueSchema } from "../lib/schemas";

const POLL_MS = 10_000;

function Dot({ ok }: { readonly ok: boolean }): React.ReactNode {
  return (
    <span
      aria-hidden="true"
      className={`inline-block h-2.5 w-2.5 rounded-full ${ok ? "bg-emerald-400" : "bg-red-500"}`}
    />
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
    <section className="max-w-md space-y-4">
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
    </section>
  );
}
