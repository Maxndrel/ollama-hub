import type { RunStatus } from "../lib/runs-api";

const STYLES: Record<RunStatus, string> = {
  queued: "bg-slate-700/60 text-slate-200",
  running: "bg-ember/15 text-ember",
  waiting_approval: "bg-gold/15 text-gold",
  succeeded: "bg-leaf/15 text-leaf",
  failed: "bg-flare/15 text-flare",
  cancelled: "bg-slate-800 text-slate-400",
};

const DOTS: Record<RunStatus, string> = {
  queued: "bg-slate-400",
  running: "bg-ember motion-safe:animate-pulse",
  waiting_approval: "bg-gold motion-safe:animate-pulse",
  succeeded: "bg-leaf",
  failed: "bg-flare",
  cancelled: "bg-slate-500",
};

export const STRIPE: Record<RunStatus, string> = {
  queued: "bg-slate-500",
  running: "bg-ember",
  waiting_approval: "bg-gold",
  succeeded: "bg-leaf",
  failed: "bg-flare",
  cancelled: "bg-slate-600",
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
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${STYLES[status]}`}
    >
      <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${DOTS[status]}`} />
      {LABELS[status]}
    </span>
  );
}
