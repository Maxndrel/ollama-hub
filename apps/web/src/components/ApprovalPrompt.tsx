import { useMutation } from "@tanstack/react-query";
import { decideApproval } from "../lib/runs-api";

export function ApprovalPrompt({
  runId,
  name,
  args,
  onDecided,
}: {
  readonly runId: string;
  readonly name: string;
  readonly args: string;
  readonly onDecided: () => void;
}): React.ReactNode {
  const decide = useMutation({
    mutationFn: (decision: "approve" | "deny") => decideApproval(runId, decision),
    onSuccess: () => {
      onDecided();
    },
  });

  return (
    <div className="space-y-2 rounded border border-amber-700 bg-amber-950 p-3">
      <p className="text-sm font-medium text-amber-200">The agent wants to run {name}</p>
      <pre className="max-h-60 overflow-auto rounded bg-slate-950 p-2 text-xs break-words whitespace-pre-wrap">
        {args}
      </pre>
      <p className="text-xs text-amber-300">
        The run is paused. If you do not answer in time, it counts as a denial.
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          disabled={decide.isPending}
          onClick={() => {
            decide.mutate("approve");
          }}
          className="rounded bg-emerald-800 px-3 py-1.5 text-sm disabled:opacity-50"
        >
          Approve
        </button>
        <button
          type="button"
          disabled={decide.isPending}
          onClick={() => {
            decide.mutate("deny");
          }}
          className="rounded bg-slate-700 px-3 py-1.5 text-sm disabled:opacity-50"
        >
          Deny
        </button>
      </div>
      {decide.isError ? (
        <p role="alert" className="text-sm text-red-300">
          {decide.error.message}
        </p>
      ) : null}
    </div>
  );
}
