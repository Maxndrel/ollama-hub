import { useMutation } from "@tanstack/react-query";
import { decideApproval } from "../lib/runs-api";
import { Icon } from "./Icon";
import { buttonClass, PRE } from "./ui";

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
    <div className="approval-glow space-y-3 rounded-2xl border border-gold/60 bg-gold/10 p-4">
      <div className="flex items-center gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gold/20 text-gold">
          <Icon name="shield" />
        </span>
        <p className="text-base font-semibold text-gold">The agent wants to run {name}</p>
      </div>
      <pre className={PRE}>{args}</pre>
      <p className="text-xs text-slate-300">
        The run is paused. If you do not answer in time, it counts as a denial.
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          disabled={decide.isPending}
          onClick={() => {
            decide.mutate("approve");
          }}
          className={buttonClass("approve")}
        >
          <Icon name="check" className="h-4 w-4" />
          Approve
        </button>
        <button
          type="button"
          disabled={decide.isPending}
          onClick={() => {
            decide.mutate("deny");
          }}
          className={buttonClass("secondary")}
        >
          <Icon name="x" className="h-4 w-4" />
          Deny
        </button>
      </div>
      {decide.isError ? (
        <p role="alert" className="text-sm text-flare">
          {decide.error.message}
        </p>
      ) : null}
    </div>
  );
}
