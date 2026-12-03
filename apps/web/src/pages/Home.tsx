import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Icon } from "../components/Icon";
import { RunStatusBadge, STRIPE } from "../components/RunStatusBadge";
import { buttonClass, PageHeader, Panel } from "../components/ui";
import { apiGet } from "../lib/api";
import { timeAgo } from "../lib/format";
import { getMonitor } from "../lib/monitor-api";
import { listRuns } from "../lib/runs-api";
import { healthSchema, queueSchema } from "../lib/schemas";

const RADIUS = 56;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

function Gauge({
  percent,
  usedMib,
  totalMib,
}: {
  readonly percent: number;
  readonly usedMib: number;
  readonly totalMib: number;
}): React.ReactNode {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      setShown(true);
    });
    return () => {
      cancelAnimationFrame(id);
    };
  }, []);
  const offset = shown ? CIRCUMFERENCE * (1 - percent / 100) : CIRCUMFERENCE;

  return (
    <div
      role="meter"
      aria-label="GPU memory in use"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      className="relative mx-auto h-44 w-44"
    >
      <svg viewBox="0 0 140 140" className="h-full w-full -rotate-90">
        <defs>
          <linearGradient id="gauge-fill" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#ff6a1f" />
            <stop offset="100%" stopColor="#ffc53d" />
          </linearGradient>
        </defs>
        <circle cx="70" cy="70" r={RADIUS} fill="none" stroke="var(--color-rule)" strokeWidth="10" />
        <circle
          cx="70"
          cy="70"
          r={RADIUS}
          fill="none"
          stroke="url(#gauge-fill)"
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={CIRCUMFERENCE}
          strokeDashoffset={offset}
          style={{ transition: "stroke-dashoffset 900ms cubic-bezier(0.2, 0.8, 0.2, 1)" }}
        />
      </svg>
      <div className="absolute inset-0 grid place-content-center text-center">
        <span className="text-3xl font-semibold">
          {(usedMib / 1024).toFixed(1)}
          <span className="text-base text-slate-400"> GB</span>
        </span>
        <span className="text-xs text-slate-400">of {(totalMib / 1024).toFixed(1)} GB</span>
      </div>
    </div>
  );
}

function Skeleton({ className }: { readonly className: string }): React.ReactNode {
  return <div aria-hidden="true" className={`animate-pulse rounded-xl bg-raised ${className}`} />;
}

export function Home(): React.ReactNode {
  const health = useQuery({
    queryKey: ["health"],
    queryFn: () => apiGet("/health", healthSchema),
    refetchInterval: 10_000,
  });
  const queue = useQuery({
    queryKey: ["queue"],
    queryFn: () => apiGet("/api/queue", queueSchema),
    refetchInterval: 5_000,
  });
  const monitor = useQuery({ queryKey: ["monitor"], queryFn: getMonitor, refetchInterval: 5_000 });
  const runs = useQuery({ queryKey: ["runs"], queryFn: listRuns, refetchInterval: 5_000 });

  const gpu = monitor.data?.gpu ?? null;
  const percent =
    gpu === null || gpu.totalMib === 0
      ? 0
      : Math.min(100, Math.round((gpu.usedMib / gpu.totalMib) * 100));
  const recent = (runs.data ?? []).slice(0, 5);

  return (
    <section className="max-w-6xl">
      <PageHeader
        title="Status"
        icon="status"
        subtitle={
          health.isSuccess
            ? `Gateway v${health.data.version} is running.`
            : "Waiting for the gateway..."
        }
        actions={
          <>
            <Link to="/chat" className={buttonClass("secondary")}>
              <Icon name="chat" className="h-4 w-4" />
              New chat
            </Link>
            <Link to="/runs" className={buttonClass("primary")}>
              <Icon name="play" className="h-4 w-4" />
              Start a run
            </Link>
          </>
        }
      />

      <div className="grid gap-5 lg:grid-cols-3">
        <Panel title="GPU memory" icon="cpu" className="rise">
          {monitor.isPending ? <Skeleton className="mx-auto h-44 w-44 rounded-full" /> : null}
          {monitor.isError ? <p className="text-sm text-flare">Resource usage unavailable.</p> : null}
          {monitor.isSuccess && gpu === null ? (
            <p className="text-sm text-slate-400">GPU information is not available.</p>
          ) : null}
          {gpu === null ? null : (
            <div className="space-y-4">
              <Gauge percent={percent} usedMib={gpu.usedMib} totalMib={gpu.totalMib} />
              <div className="space-y-1 text-center">
                <p className="text-sm font-medium">{gpu.name}</p>
                <p className="text-xs text-slate-400">
                  {String(gpu.usedMib)} / {String(gpu.totalMib)} MiB
                  {gpu.temperatureC === null || gpu.temperatureC === undefined
                    ? ""
                    : `, ${String(gpu.temperatureC)} °C`}
                </p>
                {monitor.data?.othersUsedMib === null ||
                monitor.data?.othersUsedMib === undefined ? null : (
                  <p className="text-xs text-slate-500">
                    Other programs use {String(monitor.data.othersUsedMib)} MiB.
                  </p>
                )}
              </div>
            </div>
          )}
        </Panel>

        <div className="space-y-5 lg:col-span-2">
          <Panel
            title="Inference lane"
            icon="runs"
            className="rise"
            action={
              queue.isSuccess ? (
                <span className="text-xs text-slate-400">
                  {String(queue.data.running)}/{String(queue.data.concurrency)} running,{" "}
                  {String(queue.data.queued)} queued
                </span>
              ) : null
            }
          >
            {queue.isPending ? <Skeleton className="h-10" /> : null}
            {queue.isError ? <p className="text-sm text-flare">Queue unavailable.</p> : null}
            {queue.isSuccess ? (
              <div className="space-y-4">
                <div className="relative h-10 overflow-hidden rounded-full border border-rule bg-ink/60">
                  {queue.data.running > 0 ? (
                    <div className="lane-runner absolute inset-y-1 left-1 w-1/3 rounded-full bg-gradient-to-r from-ember to-gold shadow-[0_0_18px_var(--color-ember)]" />
                  ) : (
                    <p className="grid h-full place-items-center text-sm text-slate-400">
                      The lane is free.
                    </p>
                  )}
                </div>
                <div
                  className="flex flex-wrap gap-1.5"
                  role="img"
                  aria-label={`${String(queue.data.queued)} of ${String(queue.data.maxQueued)} queue slots used`}
                >
                  {Array.from({ length: queue.data.maxQueued }, (_, index) => (
                    <span
                      key={index}
                      className={`h-2.5 w-5 rounded-full ${
                        index < queue.data.queued ? "bg-gold" : "bg-rule"
                      }`}
                    />
                  ))}
                </div>
              </div>
            ) : null}
          </Panel>

          <Panel title="Loaded models" icon="models" className="rise">
            {monitor.isPending ? <Skeleton className="h-12" /> : null}
            {monitor.isSuccess && monitor.data.loaded.length === 0 ? (
              <p className="text-sm text-slate-400">
                No model is loaded. The next chat or run will load one.
              </p>
            ) : null}
            {monitor.isSuccess && monitor.data.loaded.length > 0 ? (
              <ul className="space-y-3">
                {monitor.data.loaded.map((model) => (
                  <li key={model.name} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-3 text-sm">
                      <span className="truncate font-medium">{model.name}</span>
                      <span
                        className={model.gpuPercent >= 100 ? "text-leaf" : "text-gold"}
                        title={`${(model.sizeVramBytes / 1024 ** 3).toFixed(1)} GB of ${(model.sizeBytes / 1024 ** 3).toFixed(1)} GB in VRAM`}
                      >
                        {model.gpuPercent >= 100
                          ? "100% GPU"
                          : `${String(model.gpuPercent)}% GPU, ${String(100 - model.gpuPercent)}% RAM`}
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-rule">
                      <div
                        className="h-full rounded-full bg-ember transition-[width] duration-700"
                        style={{ width: `${String(Math.min(100, model.gpuPercent))}%` }}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            ) : null}
          </Panel>
        </div>
      </div>

      <Panel
        title="Recent runs"
        icon="clock"
        className="rise mt-5"
        action={
          <Link to="/runs" className="text-xs text-ember hover:underline">
            See all
          </Link>
        }
      >
        {runs.isPending ? <Skeleton className="h-16" /> : null}
        {runs.isSuccess && recent.length === 0 ? (
          <p className="text-sm text-slate-400">
            No runs yet. Start one from the Runs page and it will show up here.
          </p>
        ) : null}
        {recent.length > 0 ? (
          <ul className="divide-y divide-rule/70">
            {recent.map((run) => (
              <li key={run.id}>
                <Link
                  to={`/runs/${run.id}`}
                  className="group relative flex items-center gap-3 py-3 pl-4 transition hover:bg-raised/40"
                >
                  <span
                    aria-hidden="true"
                    className={`absolute inset-y-2 left-0 w-1 rounded-full ${STRIPE[run.status]}`}
                  />
                  <span className="min-w-0 flex-1 truncate text-sm">{run.input}</span>
                  <span className="hidden text-xs text-slate-500 sm:inline">
                    {timeAgo(run.createdAt)}
                  </span>
                  <RunStatusBadge status={run.status} />
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
      </Panel>
    </section>
  );
}
