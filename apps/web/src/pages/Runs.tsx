import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ApprovalPrompt } from "../components/ApprovalPrompt";
import { Icon, type IconName } from "../components/Icon";
import { RunStatusBadge, STRIPE } from "../components/RunStatusBadge";
import {
  buttonClass,
  FIELD,
  PageHeader,
  Panel,
  PRE,
  Timeline,
  TimelineItem,
  type Tone,
} from "../components/ui";
import { listAgents } from "../lib/agents-api";
import { timeAgo } from "../lib/format";
import {
  INITIAL_LIVE,
  awaitingApproval,
  connectionClosed,
  failLive,
  reduceLive,
  type LiveItem,
  type LiveState,
} from "../lib/run-live";
import { cancelRun, isActiveStatus, listRuns, streamRun, type RunSummary } from "../lib/runs-api";

function isAbort(caught: unknown): boolean {
  return caught instanceof DOMException && caught.name === "AbortError";
}

function itemMeta(item: LiveItem): { readonly icon: IconName; readonly tone: Tone } {
  switch (item.kind) {
    case "queued":
      return { icon: "clock", tone: "muted" };
    case "started":
      return { icon: "play", tone: "ember" };
    case "step":
      return { icon: "cpu", tone: "ember" };
    case "text":
      return { icon: "chat", tone: "muted" };
    case "approval":
      return { icon: "shield", tone: "gold" };
    case "approval_result":
      return item.approved ? { icon: "check", tone: "leaf" } : { icon: "x", tone: "flare" };
    case "tool_call":
      return { icon: "wrench", tone: "muted" };
    case "tool_result":
      return item.ok ? { icon: "check", tone: "leaf" } : { icon: "alert", tone: "flare" };
  }
}

function LiveItemBody({ item }: { readonly item: LiveItem }): React.ReactNode {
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
        <p className="text-sm font-semibold">
          Step {String(item.step)} of {String(item.maxSteps)}
        </p>
      );
    case "text":
      return (
        <p className="max-w-[70ch] font-serif text-base leading-relaxed whitespace-pre-wrap">
          {item.text}
        </p>
      );
    case "approval":
      return (
        <div className="text-sm">
          <p className="text-gold">Waiting for your approval to run {item.name}</p>
          <pre className={PRE}>{item.args}</pre>
        </div>
      );
    case "approval_result":
      return (
        <p className={item.approved ? "text-sm text-leaf" : "text-sm text-flare"}>
          {item.approved
            ? `Approved ${item.name}`
            : `Denied ${item.name}${item.reason === null ? "" : `: ${item.reason}`}`}
        </p>
      );
    case "tool_call":
      return (
        <div className="text-sm">
          <p className="text-slate-300">Calling {item.name}</p>
          <pre className={PRE}>{item.args}</pre>
        </div>
      );
    case "tool_result":
      return (
        <div className="text-sm">
          <p className={item.ok ? "text-leaf" : "text-flare"}>
            {item.name} {item.ok ? "returned" : "failed"}
          </p>
          <pre className={PRE}>{item.content}</pre>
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

  return (
    <div className="space-y-5">
      <Panel title="Start a run" icon="play">
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (canStart) {
              void start();
            }
          }}
        >
          {agents.isSuccess && choices.length === 0 ? (
            <p className="text-sm text-slate-400">
              No agents yet.{" "}
              <Link to="/agents" className="text-ember underline">
                Create one
              </Link>{" "}
              first.
            </p>
          ) : (
            <>
              <div>
                <label htmlFor="run-agent" className="mb-1.5 block text-sm font-medium">
                  Agent
                </label>
                <select
                  id="run-agent"
                  value={selectedId}
                  onChange={(event) => {
                    setAgentId(event.target.value);
                  }}
                  className={FIELD}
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
                <label htmlFor="run-input" className="mb-1.5 block text-sm font-medium">
                  Task
                </label>
                <textarea
                  id="run-input"
                  value={input}
                  rows={3}
                  maxLength={16000}
                  placeholder="What should the agent do?"
                  onChange={(event) => {
                    setInput(event.target.value);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && canStart) {
                      event.preventDefault();
                      void start();
                    }
                  }}
                  className={FIELD}
                />
                <p className="mt-1 text-xs text-slate-500">Press Ctrl+Enter to run.</p>
              </div>
              <button type="submit" disabled={!canStart} className={buttonClass("primary")}>
                <Icon name="play" className="h-4 w-4" />
                {streaming ? "Running..." : "Run"}
              </button>
            </>
          )}
        </form>
      </Panel>

      {live === null ? null : (
        <Panel
          title={
            live.phase === "streaming" ? "Running..." : live.phase === "done" ? "Finished" : "Stopped"
          }
          icon={live.phase === "failed" ? "alert" : "cpu"}
          className="page-in"
          action={
            <div className="flex items-center gap-2">
              {live.runId === null ? null : (
                <Link to={`/runs/${live.runId}`} className="text-sm text-ember underline">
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
                  className={`${buttonClass("ghost")} min-h-8 px-3`}
                >
                  <Icon name="stop" className="h-4 w-4" />
                  Cancel run
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setLive(null);
                  }}
                  className={`${buttonClass("ghost")} min-h-8 px-3`}
                >
                  Dismiss
                </button>
              )}
            </div>
          }
        >
          <div className="space-y-4">
            {live.items.length === 0 ? null : (
              <Timeline>
                {live.items.map((item) => {
                  const meta = itemMeta(item);
                  return (
                    <TimelineItem key={item.id} icon={meta.icon} tone={meta.tone}>
                      <LiveItemBody item={item} />
                    </TimelineItem>
                  );
                })}
              </Timeline>
            )}
            <LiveApproval live={live} />
            {live.error === null ? null : (
              <p role="alert" className="rounded-xl bg-flare/15 p-3 text-sm text-flare">
                {live.error}
              </p>
            )}
            {cancelError === null ? null : (
              <p role="alert" className="rounded-xl bg-flare/15 p-3 text-sm text-flare">
                {cancelError}
              </p>
            )}
            <p className="text-xs text-slate-500">
              Leaving this page does not stop the run. Find it again in the list below.
            </p>
          </div>
        </Panel>
      )}
    </div>
  );
}

function RunRow({ run, index }: { readonly run: RunSummary; readonly index: number }): React.ReactNode {
  return (
    <li className="rise" style={{ animationDelay: `${String(Math.min(index, 10) * 40)}ms` }}>
      <Link
        to={`/runs/${run.id}`}
        className="relative block space-y-2 overflow-hidden rounded-2xl border border-rule bg-panel/60 py-4 pr-4 pl-5 transition hover:-translate-y-0.5 hover:border-ember/50 hover:bg-panel"
      >
        <span aria-hidden="true" className={`absolute inset-y-0 left-0 w-1 ${STRIPE[run.status]}`} />
        <div className="flex items-center gap-3">
          <RunStatusBadge status={run.status} />
          <span className="text-xs text-slate-500">{timeAgo(run.createdAt)}</span>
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
    <section className="max-w-4xl space-y-6">
      <PageHeader
        title="Runs"
        icon="runs"
        subtitle="Give an agent a task and watch it work."
      />
      <StartRun />
      <div className="space-y-3">
        <h2 className="text-sm font-semibold text-slate-300">History</h2>
        {runs.isPending ? <p className="text-slate-400">Loading runs...</p> : null}
        {runs.isError ? (
          <p role="alert" className="text-flare">
            Could not load runs: {runs.error.message}
          </p>
        ) : null}
        {runs.isSuccess ? (
          <ul className="space-y-2.5">
            {runs.data.map((run, index) => (
              <RunRow key={run.id} run={run} index={index} />
            ))}
            {runs.data.length === 0 ? (
              <li className="text-slate-400">No runs yet. Start one above.</li>
            ) : null}
          </ul>
        ) : null}
      </div>
    </section>
  );
}
