import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  createAgent,
  deleteAgent,
  listAgents,
  listAgentVersions,
  updateAgent,
  type AgentEntry,
  type AgentInput,
} from "../lib/agents-api";
import { listTools } from "../lib/agents-api";
import { listModels } from "../lib/models-api";

const MAX_TOOLS = 5;

const EMPTY_INPUT: AgentInput = { name: "", model: "", systemPrompt: "", maxSteps: 5, tools: [] };

type Editing = { readonly kind: "new" } | { readonly kind: "edit"; readonly entry: AgentEntry };

function AgentForm({
  initial,
  installed,
  installedKnown,
  toolOptions,
  saving,
  error,
  onSubmit,
  onCancel,
}: {
  readonly initial: AgentInput;
  readonly installed: readonly string[];
  readonly installedKnown: boolean;
  readonly toolOptions: readonly { readonly name: string; readonly description: string }[];
  readonly saving: boolean;
  readonly error: string | null;
  readonly onSubmit: (input: AgentInput) => void;
  readonly onCancel: () => void;
}): React.ReactNode {
  const [name, setName] = useState(initial.name);
  const [model, setModel] = useState(initial.model);
  const [systemPrompt, setSystemPrompt] = useState(initial.systemPrompt);
  const [maxSteps, setMaxSteps] = useState(String(initial.maxSteps));
  const [tools, setTools] = useState<readonly string[]>(initial.tools);

  const steps = Number(maxSteps);
  const stepsValid = Number.isInteger(steps) && steps >= 1 && steps <= 20;
  const canSave = name.trim() !== "" && model.trim() !== "" && stepsValid && !saving;
  const missingModel = installedKnown && model.trim() !== "" && !installed.includes(model.trim());
  const inputClass = "w-full rounded border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm";

  return (
    <form
      className="space-y-3 rounded border border-slate-800 bg-slate-900 p-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSave) {
          onSubmit({
            name: name.trim(),
            model: model.trim(),
            systemPrompt,
            maxSteps: steps,
            tools,
          });
        }
      }}
    >
      <div>
        <label htmlFor="agent-name" className="mb-1 block text-sm font-medium">
          Name
        </label>
        <input
          id="agent-name"
          value={name}
          maxLength={80}
          onChange={(event) => {
            setName(event.target.value);
          }}
          className={inputClass}
        />
      </div>
      <div>
        <label htmlFor="agent-model" className="mb-1 block text-sm font-medium">
          Model
        </label>
        <input
          id="agent-model"
          list="installed-models"
          value={model}
          onChange={(event) => {
            setModel(event.target.value);
          }}
          placeholder="for example qwen3:1.7b"
          className={inputClass}
        />
        <datalist id="installed-models">
          {installed.map((installedName) => (
            <option key={installedName} value={installedName} />
          ))}
        </datalist>
        {missingModel ? (
          <p className="mt-1 text-xs text-amber-300">
            This model is not installed yet. You can save, but download it on the Models page before
            running the agent.
          </p>
        ) : null}
      </div>
      <div>
        <label htmlFor="agent-prompt" className="mb-1 block text-sm font-medium">
          System prompt
        </label>
        <textarea
          id="agent-prompt"
          value={systemPrompt}
          maxLength={8000}
          rows={6}
          onChange={(event) => {
            setSystemPrompt(event.target.value);
          }}
          className={inputClass}
        />
      </div>
      <div>
        <label htmlFor="agent-steps" className="mb-1 block text-sm font-medium">
          Max steps (1 to 20)
        </label>
        <input
          id="agent-steps"
          value={maxSteps}
          inputMode="numeric"
          onChange={(event) => {
            setMaxSteps(event.target.value);
          }}
          className={`${inputClass} w-24`}
        />
        {stepsValid ? null : (
          <p className="mt-1 text-xs text-red-300">Enter a whole number from 1 to 20.</p>
        )}
      </div>
      <fieldset>
        <legend className="mb-1 text-sm font-medium">
          Tools ({String(tools.length)} of {String(MAX_TOOLS)})
        </legend>
        {toolOptions.length === 0 ? (
          <p className="text-xs text-slate-400">No tools available.</p>
        ) : (
          <ul className="space-y-1">
            {toolOptions.map((tool) => {
              const checked = tools.includes(tool.name);
              const full = !checked && tools.length >= MAX_TOOLS;
              return (
                <li key={tool.name}>
                  <label className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={full}
                      onChange={() => {
                        setTools(
                          checked
                            ? tools.filter((toolName) => toolName !== tool.name)
                            : [...tools, tool.name],
                        );
                      }}
                    />
                    <span>
                      {tool.name}
                      <span className="block text-xs text-slate-400">{tool.description}</span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </fieldset>
      {error === null ? null : (
        <p role="alert" className="rounded bg-red-950 p-2 text-sm text-red-200">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={!canSave}
          className="rounded bg-slate-700 px-3 py-1.5 text-sm disabled:opacity-50"
        >
          {saving ? "Saving..." : "Save"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded px-3 py-1.5 text-sm text-slate-300 hover:bg-slate-800"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

function VersionHistory({ agentId }: { readonly agentId: string }): React.ReactNode {
  const versions = useQuery({
    queryKey: ["agent-versions", agentId],
    queryFn: () => listAgentVersions(agentId),
  });

  if (versions.isPending) {
    return <p className="text-sm text-slate-400">Loading history...</p>;
  }
  if (versions.isError) {
    return <p className="text-sm text-red-300">Could not load history.</p>;
  }
  return (
    <ul className="space-y-1 text-sm text-slate-300">
      {versions.data.map((version) => (
        <li key={version.id}>
          v{String(version.version)} · {version.model} · {String(version.maxSteps)} steps ·{" "}
          {version.tools.length === 0 ? "no tools" : version.tools.join(", ")} ·{" "}
          {new Date(version.createdAt).toLocaleString()}
        </li>
      ))}
    </ul>
  );
}

function AgentRow({
  entry,
  expanded,
  onEdit,
  onToggleHistory,
  onDelete,
}: {
  readonly entry: AgentEntry;
  readonly expanded: boolean;
  readonly onEdit: () => void;
  readonly onToggleHistory: () => void;
  readonly onDelete: () => void;
}): React.ReactNode {
  const { agent, version } = entry;
  return (
    <li className="space-y-2 rounded border border-slate-800 bg-slate-900 p-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{agent.name}</p>
          <p className="text-sm text-slate-400">
            {version === null
              ? "No version"
              : `${version.model} · v${String(version.version)} · ${String(version.maxSteps)} steps`}
          </p>
        </div>
        <button
          type="button"
          onClick={onEdit}
          className="rounded px-3 py-1 text-sm text-slate-300 hover:bg-slate-800"
        >
          Edit
        </button>
        <button
          type="button"
          onClick={onToggleHistory}
          className="rounded px-3 py-1 text-sm text-slate-300 hover:bg-slate-800"
        >
          {expanded ? "Hide history" : "History"}
        </button>
        <button
          type="button"
          onClick={onDelete}
          className="rounded px-3 py-1 text-sm text-slate-300 hover:bg-slate-800"
        >
          Delete
        </button>
      </div>
      {version === null || version.systemPrompt === "" ? null : (
        <p className="line-clamp-2 text-sm text-slate-400">{version.systemPrompt}</p>
      )}
      {expanded ? <VersionHistory agentId={agent.id} /> : null}
    </li>
  );
}

export function Agents(): React.ReactNode {
  const queryClient = useQueryClient();
  const agents = useQuery({ queryKey: ["agents"], queryFn: listAgents });
  const models = useQuery({ queryKey: ["models"], queryFn: listModels });
  const toolList = useQuery({ queryKey: ["tools"], queryFn: listTools });
  const [editing, setEditing] = useState<Editing | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = async (): Promise<void> => {
    await queryClient.invalidateQueries({ queryKey: ["agents"] });
    await queryClient.invalidateQueries({ queryKey: ["agent-versions"] });
  };

  const save = useMutation({
    mutationFn: (args: { readonly id: string | null; readonly input: AgentInput }) =>
      args.id === null ? createAgent(args.input) : updateAgent(args.id, args.input),
    onSuccess: async () => {
      setEditing(null);
      await refresh();
    },
  });

  const remove = useMutation({
    mutationFn: deleteAgent,
    onSuccess: refresh,
    onError: (caught: Error) => {
      setError(caught.message);
    },
  });

  const installed = models.data?.models.map((model) => model.name) ?? [];
  const initial: AgentInput =
    editing?.kind === "edit" && editing.entry.version !== null
      ? {
          name: editing.entry.agent.name,
          model: editing.entry.version.model,
          systemPrompt: editing.entry.version.systemPrompt,
          maxSteps: editing.entry.version.maxSteps,
          tools: editing.entry.version.tools,
        }
      : EMPTY_INPUT;

  function handleDelete(entry: AgentEntry): void {
    if (window.confirm(`Delete ${entry.agent.name}? All of its versions are deleted too.`)) {
      setError(null);
      remove.mutate(entry.agent.id);
    }
  }

  return (
    <section className="max-w-3xl space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Agents</h1>
        {editing === null ? (
          <button
            type="button"
            onClick={() => {
              save.reset();
              setEditing({ kind: "new" });
            }}
            className="rounded bg-slate-700 px-3 py-1.5 text-sm"
          >
            New agent
          </button>
        ) : null}
      </div>

      {error === null ? null : (
        <p role="alert" className="rounded bg-red-950 p-3 text-sm text-red-200">
          {error}
        </p>
      )}

      {editing === null ? null : (
        <AgentForm
          key={editing.kind === "edit" ? editing.entry.agent.id : "new"}
          initial={initial}
          installed={installed}
          installedKnown={models.isSuccess}
          toolOptions={toolList.data ?? []}
          saving={save.isPending}
          error={save.isError ? save.error.message : null}
          onSubmit={(input) => {
            save.mutate({ id: editing.kind === "edit" ? editing.entry.agent.id : null, input });
          }}
          onCancel={() => {
            setEditing(null);
          }}
        />
      )}

      {agents.isPending ? <p className="text-slate-400">Loading agents...</p> : null}
      {agents.isError ? (
        <p role="alert" className="text-red-300">
          Could not load agents: {agents.error.message}
        </p>
      ) : null}
      {agents.isSuccess ? (
        <ul className="space-y-2">
          {agents.data.map((entry) => (
            <AgentRow
              key={entry.agent.id}
              entry={entry}
              expanded={expandedId === entry.agent.id}
              onEdit={() => {
                save.reset();
                setEditing({ kind: "edit", entry });
              }}
              onToggleHistory={() => {
                setExpandedId(expandedId === entry.agent.id ? null : entry.agent.id);
              }}
              onDelete={() => {
                handleDelete(entry);
              }}
            />
          ))}
          {agents.data.length === 0 ? (
            <li className="text-slate-400">No agents yet. Create one to get started.</li>
          ) : null}
        </ul>
      ) : null}
    </section>
  );
}
