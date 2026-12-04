import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Icon } from "../components/Icon";
import { buttonClass, FIELD, PageHeader, Panel } from "../components/ui";
import {
  deleteModel,
  listModels,
  pullModel,
  updateModelSettings,
  type FitLevel,
  type ModelEntry,
  type ModelSettingsInput,
} from "../lib/models-api";
import { createPullTracker } from "../lib/pull-tracker";

const FIT_BADGES: Record<FitLevel, { label: string; className: string }> = {
  gpu: { label: "Fits in VRAM", className: "bg-leaf/15 text-leaf" },
  partial: { label: "Partial offload", className: "bg-gold/15 text-gold" },
  cpu: { label: "CPU-heavy", className: "bg-flare/15 text-flare" },
};

const SELECT =
  "rounded-lg border border-rule bg-ink/70 px-2 py-1.5 text-sm text-paper focus:border-ember focus:outline-none disabled:opacity-50";

const CONTEXT_CHOICES = [2048, 4096, 8192, 16_384];

function formatBytes(bytes: number): string {
  const gib = bytes / 1024 ** 3;
  if (gib >= 1) {
    return `${gib.toFixed(1)} GB`;
  }
  return `${String(Math.round(bytes / 1024 ** 2))} MB`;
}

interface PullState {
  readonly name: string;
  readonly status: string;
  readonly percent: number | null;
}

function Chip({ children }: { readonly children: React.ReactNode }): React.ReactNode {
  return <span className="rounded-full bg-ink/70 px-2.5 py-0.5 text-xs text-slate-300">{children}</span>;
}

function ModelRow({
  model,
  index,
  busy,
  defaultCtx,
  saving,
  onDelete,
  onSettings,
}: {
  readonly model: ModelEntry;
  readonly index: number;
  readonly busy: boolean;
  readonly defaultCtx: number;
  readonly saving: boolean;
  readonly onDelete: (name: string) => void;
  readonly onSettings: (name: string, input: ModelSettingsInput) => void;
}): React.ReactNode {
  const { overrides } = model.settings;
  const ctxChoices = [
    ...new Set([...CONTEXT_CHOICES, ...(overrides.numCtx === null ? [] : [overrides.numCtx])]),
  ].sort((a, b) => a - b);
  const thinkValue = overrides.thinkDefault === null ? "" : overrides.thinkDefault ? "on" : "off";
  const badge = model.fit === null ? null : FIT_BADGES[model.fit.level];
  const details = [model.parameterSize, model.quantization, model.family].filter(
    (part): part is string => typeof part === "string" && part !== "",
  );

  return (
    <li
      className="rise flex flex-wrap items-center gap-4 rounded-2xl border border-rule bg-panel/60 p-4 transition hover:border-ember/40"
      style={{ animationDelay: `${String(Math.min(index, 10) * 40)}ms` }}
    >
      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-ember/15 text-ember ring-1 ring-ember/30">
        <Icon name="models" filled={model.running} className="h-5 w-5" />
      </span>
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className="truncate text-base font-semibold">{model.name}</p>
        <div className="flex flex-wrap items-center gap-1.5">
          <Chip>{formatBytes(model.sizeBytes)}</Chip>
          {details.map((part) => (
            <Chip key={part}>{part}</Chip>
          ))}
          {model.supportsTools === null ? null : (
            <Chip>{model.supportsTools ? "Tools" : "No tools"}</Chip>
          )}
          {model.supportsThinking === true ? <Chip>Thinking</Chip> : null}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {model.running ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-ember/15 px-2.5 py-0.5 text-xs font-medium text-ember">
            <span
              aria-hidden="true"
              className="h-1.5 w-1.5 rounded-full bg-ember motion-safe:animate-pulse"
            />
            Loaded
          </span>
        ) : null}
        {badge !== null && model.fit !== null ? (
          <span
            className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${badge.className}`}
            title={`Needs about ${formatBytes(model.fit.requiredBytes)}; ${formatBytes(model.fit.availableBytes)} available`}
          >
            {badge.label}
          </span>
        ) : null}
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            onDelete(model.name);
          }}
          className={`${buttonClass("ghost")} min-h-9 px-3 hover:text-flare`}
        >
          <Icon name="trash" className="h-4 w-4" />
          Delete
        </button>
      </div>
      <div className="flex basis-full flex-wrap items-center gap-x-5 gap-y-2 border-t border-rule/60 pt-3 text-xs text-slate-300">
        <label className="flex items-center gap-2">
          <span>Context</span>
          <select
            value={overrides.numCtx === null ? "" : String(overrides.numCtx)}
            disabled={saving}
            onChange={(event) => {
              onSettings(model.name, {
                numCtx: event.target.value === "" ? null : Number(event.target.value),
              });
            }}
            className={SELECT}
          >
            <option value="">Default ({String(defaultCtx)})</option>
            {ctxChoices.map((size) => (
              <option key={size} value={String(size)}>
                {String(size)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          <span>Thinking</span>
          <select
            value={thinkValue}
            disabled={saving || model.supportsThinking === false}
            onChange={(event) => {
              const value = event.target.value;
              onSettings(model.name, { thinkDefault: value === "" ? null : value === "on" });
            }}
            className={SELECT}
          >
            <option value="">Default (off)</option>
            <option value="on">On</option>
            <option value="off">Off</option>
          </select>
        </label>
        <span className="text-slate-400">A new context size reloads the model on its next use.</span>
      </div>
    </li>
  );
}

export function Models(): React.ReactNode {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ["models"], queryFn: listModels, refetchInterval: 15_000 });
  const [newName, setNewName] = useState("");
  const [pull, setPull] = useState<PullState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const remove = useMutation({
    mutationFn: deleteModel,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["models"] });
    },
    onError: (caught: Error) => {
      setError(caught.message);
    },
  });

  const saveSettings = useMutation({
    mutationFn: (args: { readonly name: string; readonly input: ModelSettingsInput }) =>
      updateModelSettings(args.name, args.input),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["models"] });
    },
    onError: (caught: Error) => {
      setError(caught.message);
    },
  });

  async function runPull(name: string): Promise<void> {
    const controller = new AbortController();
    abortRef.current = controller;
    setError(null);
    const track = createPullTracker();
    setPull({ name, status: "starting", percent: null });
    try {
      await pullModel({
        name,
        signal: controller.signal,
        onProgress: (progress) => {
          setPull({ name, status: progress.status, percent: track(progress) });
        },
      });
      setNewName("");
      await queryClient.invalidateQueries({ queryKey: ["models"] });
    } catch (caught) {
      const aborted = caught instanceof DOMException && caught.name === "AbortError";
      if (!aborted) {
        setError(caught instanceof Error ? caught.message : "The download failed");
      }
    } finally {
      abortRef.current = null;
      setPull(null);
    }
  }

  function handleDelete(name: string): void {
    if (window.confirm(`Delete ${name}? You will have to download it again to use it.`)) {
      setError(null);
      remove.mutate(name);
    }
  }

  const data = query.data;
  const gpu = data?.gpu ?? null;
  const usedPercent =
    gpu === null || gpu.totalMib === 0
      ? 0
      : Math.min(100, Math.round((gpu.usedMib / gpu.totalMib) * 100));

  return (
    <section className="max-w-4xl space-y-6">
      <PageHeader
        title="Models"
        icon="models"
        subtitle="What is installed on this machine and how well it fits your GPU."
      />

      <Panel title="GPU" icon="cpu">
        {gpu === null ? (
          <p className="text-sm text-slate-400">GPU information is not available.</p>
        ) : (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
              <span className="font-medium">{gpu.name}</span>
              <span className="text-slate-400">
                {String(gpu.usedMib)} / {String(gpu.totalMib)} MiB used
                {gpu.temperatureC === null || gpu.temperatureC === undefined
                  ? ""
                  : `, ${String(gpu.temperatureC)} °C`}
                {data === undefined ? "" : `, context ${String(data.numCtx)}`}
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-rule">
              <div
                className={`h-full rounded-full transition-[width] duration-700 ${
                  usedPercent >= 90 ? "bg-gold" : "bg-gradient-to-r from-ember to-gold"
                }`}
                style={{ width: `${String(usedPercent)}%` }}
              />
            </div>
          </div>
        )}
      </Panel>

      {error !== null ? (
        <p role="alert" className="rounded-xl bg-flare/15 p-3 text-sm text-flare">
          {error}
        </p>
      ) : null}

      {query.isPending ? <p className="text-slate-400">Loading models...</p> : null}
      {query.isError ? (
        <p role="alert" className="text-flare">
          Could not load models: {query.error.message}
        </p>
      ) : null}

      {data === undefined ? null : (
        <ul className="space-y-3">
          {data.models.map((model, index) => (
            <ModelRow
              key={model.name}
              model={model}
              index={index}
              busy={remove.isPending}
              defaultCtx={data.numCtx}
              saving={saveSettings.isPending}
              onDelete={handleDelete}
              onSettings={(name, input) => {
                setError(null);
                saveSettings.mutate({ name, input });
              }}
            />
          ))}
          {data.models.length === 0 ? (
            <li className="text-slate-400">No models installed yet. Download one below.</li>
          ) : null}
        </ul>
      )}

      <Panel title="Get a model" icon="download">
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            const name = newName.trim();
            if (name !== "" && pull === null) {
              void runPull(name);
            }
          }}
        >
          <label htmlFor="pull-name" className="block text-sm font-medium">
            Download a model
          </label>
          <div className="flex gap-2">
            <input
              id="pull-name"
              value={newName}
              onChange={(event) => {
                setNewName(event.target.value);
              }}
              placeholder="for example qwen3:1.7b"
              disabled={pull !== null}
              className={FIELD}
            />
            <button
              type="submit"
              disabled={pull !== null || newName.trim() === ""}
              className={buttonClass("primary")}
            >
              <Icon name="download" className="h-4 w-4" />
              Download
            </button>
          </div>
        </form>

        {pull === null ? null : (
          <div className="page-in mt-4 space-y-2 rounded-xl border border-rule bg-ink/60 p-4">
            <p className="text-sm">
              {pull.name}: {pull.status}
              {pull.percent === null ? "" : ` (${String(pull.percent)}%)`}
            </p>
            <div className="h-2 overflow-hidden rounded-full bg-rule">
              <div
                className={`h-full rounded-full bg-gradient-to-r from-ember to-gold transition-[width] duration-300 ${
                  pull.percent === null ? "motion-safe:animate-pulse" : ""
                }`}
                style={{ width: `${String(pull.percent ?? 8)}%` }}
              />
            </div>
            <button
              type="button"
              onClick={() => {
                abortRef.current?.abort();
              }}
              className={`${buttonClass("ghost")} min-h-8 px-3`}
            >
              <Icon name="x" className="h-4 w-4" />
              Cancel
            </button>
          </div>
        )}
      </Panel>
    </section>
  );
}
