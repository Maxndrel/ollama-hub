import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import {
  deleteModel,
  listModels,
  pullModel,
  type FitLevel,
  type ModelEntry,
} from "../lib/models-api";
import { createPullTracker } from "../lib/pull-tracker";

const FIT_BADGES: Record<FitLevel, { label: string; className: string }> = {
  gpu: { label: "Fits in VRAM", className: "bg-emerald-900 text-emerald-200" },
  partial: { label: "Partial offload", className: "bg-amber-900 text-amber-200" },
  cpu: { label: "CPU-heavy", className: "bg-red-900 text-red-200" },
};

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

function ModelRow({
  model,
  busy,
  onDelete,
}: {
  readonly model: ModelEntry;
  readonly busy: boolean;
  readonly onDelete: (name: string) => void;
}): React.ReactNode {
  const badge = model.fit === null ? null : FIT_BADGES[model.fit.level];
  const details = [model.parameterSize, model.quantization, model.family]
    .filter((part): part is string => typeof part === "string" && part !== "")
    .join(" · ");

  return (
    <li className="flex flex-wrap items-center gap-3 rounded border border-slate-800 bg-slate-900 p-3">
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{model.name}</p>
        <p className="text-sm text-slate-400">
          {formatBytes(model.sizeBytes)}
          {details === "" ? "" : ` · ${details}`}
        </p>
      </div>
      {model.running ? (
        <span className="rounded bg-sky-900 px-2 py-0.5 text-xs text-sky-200">Loaded</span>
      ) : null}
      {badge !== null && model.fit !== null ? (
        <span
          className={`rounded px-2 py-0.5 text-xs ${badge.className}`}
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
        className="rounded px-3 py-1 text-sm text-slate-300 hover:bg-slate-800 disabled:opacity-50"
      >
        Delete
      </button>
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

  return (
    <section className="max-w-3xl space-y-6">
      <h1 className="text-xl font-semibold">Models</h1>

      {gpu === null ? (
        <p className="text-sm text-slate-400">GPU information is not available.</p>
      ) : (
        <p className="text-sm text-slate-300">
          {gpu.name}: {String(gpu.usedMib)} / {String(gpu.totalMib)} MiB used
          {gpu.temperatureC === null || gpu.temperatureC === undefined
            ? ""
            : `, ${String(gpu.temperatureC)} °C`}
          {data === undefined ? "" : ` · context ${String(data.numCtx)}`}
        </p>
      )}

      {error !== null ? (
        <p role="alert" className="rounded bg-red-950 p-3 text-sm text-red-200">
          {error}
        </p>
      ) : null}

      {query.isPending ? <p className="text-slate-400">Loading models...</p> : null}
      {query.isError ? (
        <p role="alert" className="text-red-300">
          Could not load models: {query.error.message}
        </p>
      ) : null}

      {data === undefined ? null : (
        <ul className="space-y-2">
          {data.models.map((model) => (
            <ModelRow
              key={model.name}
              model={model}
              busy={remove.isPending}
              onDelete={handleDelete}
            />
          ))}
          {data.models.length === 0 ? (
            <li className="text-slate-400">No models installed yet.</li>
          ) : null}
        </ul>
      )}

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
            className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm"
          />
          <button
            type="submit"
            disabled={pull !== null || newName.trim() === ""}
            className="rounded bg-slate-700 px-3 py-1.5 text-sm disabled:opacity-50"
          >
            Download
          </button>
        </div>
      </form>

      {pull === null ? null : (
        <div className="space-y-2 rounded border border-slate-800 bg-slate-900 p-3">
          <p className="text-sm">
            {pull.name}: {pull.status}
            {pull.percent === null ? "" : ` (${String(pull.percent)}%)`}
          </p>
          <div className="h-2 overflow-hidden rounded bg-slate-800">
            <div className="h-full bg-sky-500" style={{ width: `${String(pull.percent ?? 0)}%` }} />
          </div>
          <button
            type="button"
            onClick={() => {
              abortRef.current?.abort();
            }}
            className="rounded px-3 py-1 text-sm text-slate-300 hover:bg-slate-800"
          >
            Cancel
          </button>
        </div>
      )}
    </section>
  );
}
