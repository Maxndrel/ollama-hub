import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { ApprovalPrompt } from "../components/ApprovalPrompt";
import { RunStatusBadge } from "../components/RunStatusBadge";
import {
  cancelRun,
  getRun,
  isActiveStatus,
  modelPayloadSchema,
  toolPayloadSchema,
  type ModelPayload,
  type RunDetail as RunDetailData,
  type RunStepEntry,
  type ToolPayload,
  approvalPayloadSchema,
  pendingApproval,
  type ApprovalPayload,
} from "../lib/runs-api";

const PRE_CLASS =
  "mt-1 max-h-72 overflow-auto rounded bg-slate-950 p-2 text-xs break-words whitespace-pre-wrap";

const STEP_LABELS: Record<RunStepEntry["type"], string> = {
  model: "Model turn",
  tool_call: "Tool call",
  tool_result: "Tool result",
  approval: "Approval",
};

function formatDuration(ms: number): string {
  return ms < 1000 ? `${String(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}

function ModelStepBody({ payload }: { readonly payload: ModelPayload }): React.ReactNode {
  return (
    <div className="space-y-2 text-sm">
      {payload.content === "" ? null : <p className="whitespace-pre-wrap">{payload.content}</p>}
      {payload.thinking === undefined ? null : (
        <details>
          <summary className="cursor-pointer text-slate-400">Thinking</summary>
          <pre className={PRE_CLASS}>{payload.thinking}</pre>
        </details>
      )}
      {payload.toolCalls.map((call, index) => (
        <div key={`${call.name}-${String(index)}`}>
          <p className="text-slate-300">Asked for {call.name}</p>
          <pre className={PRE_CLASS}>{JSON.stringify(call.arguments, null, 2)}</pre>
        </div>
      ))}
      {payload.content === "" && payload.toolCalls.length === 0 ? (
        <p className="text-slate-400">(empty reply)</p>
      ) : null}
    </div>
  );
}

function ToolStepBody({ payload }: { readonly payload: ToolPayload }): React.ReactNode {
  return (
    <div className="space-y-1 text-sm">
      <p className={payload.ok ? "text-emerald-300" : "text-red-300"}>
        {payload.name} {payload.ok ? "returned" : "failed"}
      </p>
      <pre className={PRE_CLASS}>{JSON.stringify(payload.arguments, null, 2)}</pre>
      <pre className={PRE_CLASS}>{payload.content}</pre>
    </div>
  );
}

const APPROVAL_COLORS: Record<ApprovalPayload["state"], string> = {
  requested: "text-amber-300",
  approved: "text-emerald-300",
  denied: "text-red-300",
};

function approvalLabel(payload: ApprovalPayload): string {
  switch (payload.state) {
    case "requested":
      return `Asked to run ${payload.name}`;
    case "approved":
      return `Approved ${payload.name}`;
    case "denied":
      return `Denied ${payload.name}${payload.reason === undefined ? "" : `: ${payload.reason}`}`;
  }
}

function StepBody({ step }: { readonly step: RunStepEntry }): React.ReactNode {
  if (step.type === "model") {
    const parsed = modelPayloadSchema.safeParse(step.payload);
    if (parsed.success) {
      return <ModelStepBody payload={parsed.data} />;
    }
  }
  if (step.type === "tool_result") {
    const parsed = toolPayloadSchema.safeParse(step.payload);
    if (parsed.success) {
      return <ToolStepBody payload={parsed.data} />;
    }
  }
  if (step.type === "approval") {
    const parsed = approvalPayloadSchema.safeParse(step.payload);
    if (parsed.success) {
      return (
        <div className="space-y-1 text-sm">
          <p className={APPROVAL_COLORS[parsed.data.state]}>{approvalLabel(parsed.data)}</p>
          {parsed.data.state === "requested" ? (
            <pre className={PRE_CLASS}>{JSON.stringify(parsed.data.arguments, null, 2)}</pre>
          ) : null}
        </div>
      );
    }
  }
  return <pre className={PRE_CLASS}>{JSON.stringify(step.payload, null, 2)}</pre>;
}

function StepCard({ step }: { readonly step: RunStepEntry }): React.ReactNode {
  return (
    <li className="space-y-2 rounded border border-slate-800 bg-slate-900 p-3">
      <div className="flex items-center gap-3 text-xs text-slate-400">
        <span className="font-medium text-slate-200">
          {String(step.idx + 1)}. {STEP_LABELS[step.type]}
        </span>
        {step.durationMs === null ? null : <span>{formatDuration(step.durationMs)}</span>}
      </div>
      <StepBody step={step} />
    </li>
  );
}

/** A one-step run shows the same text as its only step and as the answer. Show it once. */
function answerRepeatsStep(run: RunDetailData): boolean {
  if (run.output === null || run.steps.length !== 1) {
    return false;
  }
  const only = run.steps[0];
  if (only?.type !== "model") {
    return false;
  }
  const parsed = modelPayloadSchema.safeParse(only.payload);
  return (
    parsed.success &&
    parsed.data.toolCalls.length === 0 &&
    parsed.data.content.trim() === run.output.trim()
  );
}

function emptyStepsNote(run: RunDetailData): string {
  switch (run.status) {
    case "cancelled":
      return "Cancelled before the first step finished.";
    case "failed":
      return "Failed before the first step finished.";
    default:
      return "Waiting for the first step...";
  }
}

function PendingApproval({
  run,
  onDecided,
}: {
  readonly run: RunDetailData;
  readonly onDecided: () => void;
}): React.ReactNode {
  const pending = pendingApproval(run);
  if (pending === null) {
    return null;
  }
  return (
    <ApprovalPrompt
      runId={run.id}
      name={pending.name}
      args={JSON.stringify(pending.arguments, null, 2)}
      onDecided={onDecided}
    />
  );
}

export function RunDetail(): React.ReactNode {
  const { runId } = useParams();
  const queryClient = useQueryClient();
  const run = useQuery({
    queryKey: ["run", runId],
    queryFn: () => getRun(runId ?? ""),
    enabled: runId !== undefined,
    refetchInterval: (query) => {
      const data = query.state.data;
      return data !== undefined && isActiveStatus(data.status) ? 1500 : false;
    },
  });

  const cancel = useMutation({
    mutationFn: cancelRun,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["run", runId] });
      await queryClient.invalidateQueries({ queryKey: ["runs"] });
    },
  });

  if (runId === undefined) {
    return <p className="text-slate-400">No run selected.</p>;
  }

  return (
    <section className="max-w-3xl space-y-4">
      <Link to="/runs" className="text-sm text-slate-300 underline">
        Back to runs
      </Link>
      {run.isPending ? <p className="text-slate-400">Loading run...</p> : null}
      {run.isError ? (
        <p role="alert" className="text-red-300">
          Could not load the run: {run.error.message}
        </p>
      ) : null}
      {run.isSuccess ? (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-xl font-semibold">Run</h1>
            <RunStatusBadge status={run.data.status} />
            <span className="flex-1 text-xs text-slate-400">
              {new Date(run.data.createdAt).toLocaleString()}
              {run.data.startedAt !== null && run.data.finishedAt !== null
                ? ` · ${formatDuration(run.data.finishedAt - run.data.startedAt)}`
                : ""}
            </span>
            {isActiveStatus(run.data.status) ? (
              <button
                type="button"
                disabled={cancel.isPending}
                onClick={() => {
                  cancel.mutate(run.data.id);
                }}
                className="rounded px-3 py-1 text-sm text-slate-300 hover:bg-slate-800 disabled:opacity-50"
              >
                Cancel run
              </button>
            ) : null}
          </div>
          <PendingApproval
            run={run.data}
            onDecided={() => {
              void queryClient.invalidateQueries({ queryKey: ["run", runId] });
            }}
          />
          {cancel.isError ? (
            <p role="alert" className="rounded bg-red-950 p-2 text-sm text-red-200">
              {cancel.error.message}
            </p>
          ) : null}

          <div>
            <h2 className="text-sm font-medium text-slate-300">Task</h2>
            <p className="mt-1 text-sm whitespace-pre-wrap">{run.data.input}</p>
          </div>
          {run.data.output === null || answerRepeatsStep(run.data) ? null : (
            <div>
              <h2 className="text-sm font-medium text-slate-300">Answer</h2>
              <p className="mt-1 text-sm whitespace-pre-wrap">{run.data.output}</p>
            </div>
          )}
          {run.data.error === null ? null : (
            <p role="alert" className="rounded bg-red-950 p-2 text-sm text-red-200">
              {run.data.error}
            </p>
          )}
          {run.data.metrics === null ? null : (
            <p className="text-xs text-slate-400">
              {String(run.data.metrics.promptTokens)} prompt tokens ·{" "}
              {String(run.data.metrics.completionTokens)} completion tokens
            </p>
          )}

          <div>
            <h2 className="mb-2 text-sm font-medium text-slate-300">Steps</h2>
            {run.data.steps.length === 0 ? (
              <p className="text-sm text-slate-400">{emptyStepsNote(run.data)}</p>
            ) : (
              <ul className="space-y-2">
                {run.data.steps.map((step) => (
                  <StepCard key={step.id} step={step} />
                ))}
              </ul>
            )}
          </div>
        </>
      ) : null}
    </section>
  );
}
