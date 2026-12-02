import type { RunStatus } from "../lib/runs-api";

const STYLES: Record<RunStatus, string> = {
  queued: "bg-slate-700 text-slate-200",
  running: "bg-sky-900 text-sky-200",
  waiting_approval: "bg-amber-900 text-amber-200",
  succeeded: "bg-emerald-900 text-emerald-200",
  failed: "bg-red-900 text-red-200",
  cancelled: "bg-slate-800 text-slate-300",
};

const LABELS: Record<RunStatus, string> = {
  queued: "Queued",
  running: "Running",
  waiting_approval: "Needs approval",
  succeeded: "Succeeded",
  failed: "Failed",
  cancelled: "Cancelled",
};

export function RunStatusBadge({ status }: { readonly status: RunStatus }): React.ReactNode {
  return <span className={`rounded px-2 py-0.5 text-xs ${STYLES[status]}`}>{LABELS[status]}</span>;
}
