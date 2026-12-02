import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ApprovalPrompt } from "../components/ApprovalPrompt";
import { RunStatusBadge } from "../components/RunStatusBadge";
import { listAgents } from "../lib/agents-api";
import {
  INITIAL_LIVE,
  connectionClosed,
  failLive,
  reduceLive,
  type LiveItem,
  type LiveState,
  awaitingApproval,
} from "../lib/run-live";
import { cancelRun, isActiveStatus, listRuns, streamRun, type RunSummary } from "../lib/runs-api";

const PRE_CLASS =
  "mt-1 max-h-60 overflow-auto rounded bg-slate-950 p-2 text-xs break-words whitespace-pre-wrap";

function isAbort(caught: unknown): boolean {
  return caught instanceof DOMException && caught.name === "AbortError";
}

function LiveItemRow({ item }: { readonly item: LiveItem }): React.ReactNode {
  switch (item.kind) {
    case "queued":
      return (
        <p className="text-sm text-slate-400">
          Waiting in the queue (position {String(item.position)}).
        </p>
      );
    case "started":
      return (
        <p className="text-sm text-slate-400">
          {item.expectModelLoad
            ? "Loading the model. A cold start can take about 30 seconds."
            : "Started."}
        </p>
      );
    case "step":
      return (
        <p className="text-sm font-medium">
          Step {String(item.step)} of {String(item.maxSteps)}
        </p>
      );
    case "text":
      return <p className="text-sm whitespace-pre-wrap">{item.text}</p>;
    case "approval":
      return (
        <div className="text-sm">
          <p className="text-amber-300">Waiting for your approval to run {item.name}</p>
          <pre className={PRE_CLASS}>{item.args}</pre>
        </div>
      );
    case "approval_result":
      return (
        <p className={item.approved ? "text-sm text-emerald-300" : "text-sm text-red-300"}>
          {item.approved
            ? `Approved ${item.name}`
            : `Denied ${item.name}${item.reason === null ? "" : `: ${item.reason}`}`}
        </p>
      );
    case "tool_call":
      return (
        <div className="text-sm">
          <p className="text-slate-300">Calling {item.name}</p>
          <pre className={PRE_CLASS}>{item.args}</pre>
        </div>
      );
    case "tool_result":
      return (
        <div className="text-sm">
          <p className={item.ok ? "text-emerald-300" : "text-red-300"}>
            {item.name} {item.ok ? "returned" : "failed"}
          </p>
          <pre className={PRE_CLASS}>{item.content}</pre>
        </div>
      );
  }
}

function LiveApproval({ live }: { readonly live: LiveState }): React.ReactNode {
  const waiting = awaitingApproval(live);
  if (waiting === null || live.runId === null) {
    return null;
  }
  return (
    <ApprovalPrompt
      runId={live.runId}
      name={waiting.name}
      args={waiting.args}
      onDecided={() => undefined}
    />
  );
}

function StartRun(): React.ReactNode {
  const queryClient = useQueryClient();
  const agents = useQuery({ queryKey: ["agents"], queryFn: listAgents });
  const [agentId, setAgentId] = useState("");
  const [input, setInput] = useState("");
  const [live, setLive] = useState<LiveState | null>(null);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Leaving the page closes the viewer only. The run keeps going on the gateway.
  useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    [],
  );

  const cancel = useMutation({
    mutationFn: cancelRun,
    onError: (caught: Error) => {
      setCancelError(caught.message);
    },
  });

  const choices = (agents.data ?? []).filter((entry) => entry.version !== null);
  const selectedId = choices.some((entry) => entry.agent.id === agentId)
    ? agentId
    : (choices.at(0)?.agent.id ?? "");
  const streaming = live?.phase === "streaming";
  const canStart = selectedId !== "" && input.trim() !== "" && !streaming;

  async function start(): Promise<void> {
    const controller = new AbortController();
    abortRef.current = controller;
    setCancelError(null);
    setLive(INITIAL_LIVE);
    try {
      await streamRun({
        agentId: selectedId,
        input: input.trim(),
        signal: controller.signal,
        onEvent: (event) => {
          setLive((previous) => (previous === null ? previous : reduceLive(previous, event)));
        },
      });
      setLive((previous) => (previous === null ? previous : connectionClosed(previous)));
    } catch (caught) {
      if (isAbort(caught)) {
        return;
      }
      const message = caught instanceof Error ? caught.message : "The run could not be started.";
      setLive((previous) => (previous === null ? previous : failLive(previous, message)));
    } finally {
      await queryClient.invalidateQueries({ queryKey: ["runs"] });
    }
  }

  const fieldClass = "w-full rounded border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm";

  return (
    <div className="space-y-3">
      <form
        className="space-y-3 rounded border border-slate-800 bg-slate-900 p-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (canStart) {
            void start();
          }
        }}
      >
        <h2 className="font-medium">Start a run</h2>
        {agents.isSuccess && choices.length === 0 ? (
          <p className="text-sm text-slate-400">
            No agents yet.{" "}
            <Link to="/agents" className="underline">
              Create one
            </Link>{" "}
            first.
          </p>
        ) : (
          <>
            <div>
              <label htmlFor="run-agent" className="mb-1 block text-sm font-medium">
                Agent
              </label>
              <select
                id="run-agent"
                value={selectedId}
                onChange={(event) => {
                  setAgentId(event.target.value);
                }}
                className={fieldClass}
              >
                {choices.map((entry) => (
                  <option key={entry.agent.id} value={entry.agent.id}>
                    {entry.agent.name}
                    {entry.version === null ? "" : ` (${entry.version.model})`}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="run-input" className="mb-1 block text-sm font-medium">
                Task
              </label>
              <textarea
                id="run-input"
                value={input}
                rows={3}
                maxLength={16000}
                onChange={(event) => {
                  setInput(event.target.value);
                }}
                className={fieldClass}
              />
            </div>
            <button
              type="submit"
              disabled={!canStart}
              className="rounded bg-slate-700 px-3 py-1.5 text-sm disabled:opacity-50"
            >
              {streaming ? "Running..." : "Run"}
            </button>
          </>
        )}
      </form>

      {live === null ? null : (
        <div className="space-y-2 rounded border border-slate-800 bg-slate-900 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <p className="flex-1 font-medium">
              {live.phase === "streaming" ? "Running..." : null}
              {live.phase === "done" ? "Finished" : null}
              {live.phase === "failed" ? "Stopped" : null}
            </p>
            {live.runId === null ? null : (
              <Link to={`/runs/${live.runId}`} className="text-sm text-slate-300 underline">
                Open run
              </Link>
            )}
            {live.phase === "streaming" ? (
              <button
                type="button"
                disabled={live.runId === null || cancel.isPending}
                onClick={() => {
                  if (live.runId !== null) {
                    setCancelError(null);
                    cancel.mutate(live.runId);
                  }
                }}
                className="rounded px-3 py-1 text-sm text-slate-300 hover:bg-slate-800 disabled:opacity-50"
              >
                Cancel run
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setLive(null);
                }}
                className="rounded px-3 py-1 text-sm text-slate-300 hover:bg-slate-800"
              >
                Dismiss
              </button>
            )}
          </div>
          <div className="space-y-2">
            {live.items.map((item) => (
              <LiveItemRow key={item.id} item={item} />
            ))}
          </div>
          <LiveApproval live={live} />
          {live.error === null ? null : (
            <p role="alert" className="rounded bg-red-950 p-2 text-sm text-red-200">
              {live.error}
            </p>
          )}
          {cancelError === null ? null : (
            <p role="alert" className="rounded bg-red-950 p-2 text-sm text-red-200">
              {cancelError}
            </p>
          )}
          <p className="text-xs text-slate-500">
            Leaving this page does not stop the run. Find it again in the list below.
          </p>
        </div>
      )}
    </div>
  );
}

function RunRow({ run }: { readonly run: RunSummary }): React.ReactNode {
  return (
    <li>
      <Link
        to={`/runs/${run.id}`}
        className="block space-y-1 rounded border border-slate-800 bg-slate-900 p-3 hover:bg-slate-800"
      >
        <div className="flex items-center gap-3">
          <RunStatusBadge status={run.status} />
          <span className="text-xs text-slate-400">{new Date(run.createdAt).toLocaleString()}</span>
        </div>
        <p className="line-clamp-2 text-sm">{run.input}</p>
      </Link>
    </li>
  );
}

export function Runs(): React.ReactNode {
  const runs = useQuery({
    queryKey: ["runs"],
    queryFn: listRuns,
    refetchInterval: (query) => {
      const data = query.state.data;
      return data !== undefined && data.some((run) => isActiveStatus(run.status)) ? 2000 : false;
    },
  });

  return (
    <section className="max-w-3xl space-y-6">
      <h1 className="text-xl font-semibold">Runs</h1>
      <StartRun />
      {runs.isPending ? <p className="text-slate-400">Loading runs...</p> : null}
      {runs.isError ? (
        <p role="alert" className="text-red-300">
          Could not load runs: {runs.error.message}
        </p>
      ) : null}
      {runs.isSuccess ? (
        <ul className="space-y-2">
          {runs.data.map((run) => (
            <RunRow key={run.id} run={run} />
          ))}
          {runs.data.length === 0 ? <li className="text-slate-400">No runs yet.</li> : null}
        </ul>
      ) : null}
    </section>
  );
}
