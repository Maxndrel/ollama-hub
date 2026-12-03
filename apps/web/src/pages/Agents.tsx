import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Icon } from "../components/Icon";
import { buttonClass, FIELD, PageHeader, Panel, Timeline, TimelineItem } from "../components/ui";
import {
  createAgent,
  deleteAgent,
  listAgents,
  listAgentVersions,
  listTools,
  updateAgent,
  type AgentEntry,
  type AgentInput,
} from "../lib/agents-api";
import { listModels } from "../lib/models-api";

const MAX_TOOLS = 5;

const EMPTY_INPUT: AgentInput = { name: "", model: "", systemPrompt: "", maxSteps: 5, tools: [] };

type Editing = { readonly kind: "new" } | { readonly kind: "edit"; readonly entry: AgentEntry };

function Chip({ children }: { readonly children: React.ReactNode }): React.ReactNode {
  return <span className="rounded-full bg-ink/70 px-2.5 py-0.5 text-xs text-slate-300">{children}</span>;
}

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

  return (
    <form
      className="page-in space-y-5 rounded-2xl border border-ember/40 bg-panel/80 p-5 backdrop-blur-sm"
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
        <label htmlFor="agent-name" className="mb-1.5 block text-sm font-medium">
          Name
        </label>
        <input
          id="agent-name"
          value={name}
          maxLength={80}
          onChange={(event) => {
            setName(event.target.value);
          }}
          className={FIELD}
        />
      </div>
      <div>
        <label htmlFor="agent-model" className="mb-1.5 block text-sm font-medium">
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
          className={FIELD}
        />
        <datalist id="installed-models">
          {installed.map((installedName) => (
            <option key={installedName} value={installedName} />
          ))}
        </datalist>
        {missingModel ? (
          <p className="mt-1.5 text-xs text-gold">
            This model is not installed yet. You can save, but download it on the Models page before
            running the agent.
          </p>
        ) : null}
      </div>
      <div>
        <label htmlFor="agent-prompt" className="mb-1.5 block text-sm font-medium">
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
          className={`${FIELD} font-serif`}
        />
      </div>
      <div>
        <label htmlFor="agent-steps" className="mb-1.5 block text-sm font-medium">
          Max steps (1 to 20)
        </label>
        <div className="w-28">
          <input
            id="agent-steps"
            value={maxSteps}
            inputMode="numeric"
            onChange={(event) => {
              setMaxSteps(event.target.value);
            }}
            className={FIELD}
          />
        </div>
        {stepsValid ? null : (
          <p className="mt-1.5 text-xs text-flare">Enter a whole number from 1 to 20.</p>
        )}
      </div>
      <fieldset>
        <legend className="mb-2 text-sm font-medium">
          Tools ({String(tools.length)} of {String(MAX_TOOLS)})
        </legend>
        {toolOptions.length === 0 ? (
          <p className="text-xs text-slate-400">No tools available.</p>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2">
            {toolOptions.map((tool) => {
              const checked = tools.includes(tool.name);
              const full = !checked && tools.length >= MAX_TOOLS;
              return (
                <li key={tool.name}>
                  <label className="flex h-full cursor-pointer items-start gap-3 rounded-xl border border-rule bg-ink/50 p-3 text-sm transition has-[:checked]:border-ember/60 has-[:checked]:bg-ember/10 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={full}
                      className="mt-0.5 h-4 w-4 accent-ember"
                      onChange={() => {
                        setTools(
                          checked
                            ? tools.filter((toolName) => toolName !== tool.name)
                            : [...tools, tool.name],
                        );
                      }}
                    />
                    <span>
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <Icon name="wrench" className="h-3.5 w-3.5 text-ember" />
                        {tool.name}
                      </span>
                      <span className="mt-0.5 block text-xs text-slate-400">{tool.description}</span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </fieldset>
      {error === null ? null : (
        <p role="alert" className="rounded-xl bg-flare/15 p-3 text-sm text-flare">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" disabled={!canSave} className={buttonClass("primary")}>
          <Icon name="check" className="h-4 w-4" />
          {saving ? "Saving..." : "Save"}
        </button>
        <button type="button" onClick={onCancel} className={buttonClass("ghost")}>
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
    return <p className="text-sm text-flare">Could not load history.</p>;
  }
  return (
    <Timeline>
      {versions.data.map((version) => (
        <TimelineItem key={version.id} icon="clock" tone="muted">
          <p className="text-sm font-semibold">v{String(version.version)}</p>
          <p className="text-sm text-slate-300">
            {version.model}, {String(version.maxSteps)} steps,{" "}
            {version.tools.length === 0 ? "no tools" : version.tools.join(", ")}
          </p>
          <p className="text-xs text-slate-500">{new Date(version.createdAt).toLocaleString()}</p>
        </TimelineItem>
      ))}
    </Timeline>
  );
}

function AgentRow({
  entry,
  index,
  expanded,
  onEdit,
  onToggleHistory,
  onDelete,
}: {
  readonly entry: AgentEntry;
  readonly index: number;
  readonly expanded: boolean;
  readonly onEdit: () => void;
  readonly onToggleHistory: () => void;
  readonly onDelete: () => void;
}): React.ReactNode {
  const { agent, version } = entry;
  return (
    <li
      className="rise space-y-3 rounded-2xl border border-rule bg-panel/60 p-4 transition hover:border-ember/40"
      style={{ animationDelay: `${String(Math.min(index, 10) * 40)}ms` }}
    >
      <div className="flex flex-wrap items-center gap-4">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-ember/15 text-ember ring-1 ring-ember/30">
          <Icon name="agents" className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1 space-y-1.5">
          <p className="truncate text-base font-semibold">{agent.name}</p>
          <div className="flex flex-wrap items-center gap-1.5">
            {version === null ? (
              <Chip>No version</Chip>
            ) : (
              <>
                <Chip>{version.model}</Chip>
                <Chip>v{String(version.version)}</Chip>
                <Chip>{String(version.maxSteps)} steps</Chip>
                {version.tools.map((tool) => (
                  <span
                    key={tool}
                    className="rounded-full bg-ember/15 px-2.5 py-0.5 text-xs text-ember"
                  >
                    {tool}
                  </span>
                ))}
              </>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-1">
          <button type="button" onClick={onEdit} className={`${buttonClass("ghost")} min-h-9 px-3`}>
            <Icon name="edit" className="h-4 w-4" />
            Edit
          </button>
          <button
            type="button"
            onClick={onToggleHistory}
            className={`${buttonClass("ghost")} min-h-9 px-3`}
          >
            <Icon name="history" className="h-4 w-4" />
            {expanded ? "Hide history" : "History"}
          </button>
          <button
            type="button"
            onClick={onDelete}
            className={`${buttonClass("ghost")} min-h-9 px-3 hover:text-flare`}
          >
            <Icon name="trash" className="h-4 w-4" />
            Delete
          </button>
        </div>
      </div>
      {version === null || version.systemPrompt === "" ? null : (
        <p className="line-clamp-2 max-w-[70ch] font-serif text-sm text-slate-300">
          {version.systemPrompt}
        </p>
      )}
      {expanded ? (
        <div className="page-in border-t border-rule/70 pt-4">
          <VersionHistory agentId={agent.id} />
        </div>
      ) : null}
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
    <section className="max-w-4xl space-y-6">
      <PageHeader
        title="Agents"
        icon="agents"
        subtitle="Name a model, give it instructions and choose its tools."
        actions={
          editing === null ? (
            <button
              type="button"
              onClick={() => {
                save.reset();
                setEditing({ kind: "new" });
              }}
              className={buttonClass("primary")}
            >
              <Icon name="plus" className="h-4 w-4" />
              New agent
            </button>
          ) : undefined
        }
      />

      {error === null ? null : (
        <p role="alert" className="rounded-xl bg-flare/15 p-3 text-sm text-flare">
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
        <p role="alert" className="text-flare">
          Could not load agents: {agents.error.message}
        </p>
      ) : null}
      {agents.isSuccess ? (
        <ul className="space-y-3">
          {agents.data.map((entry, index) => (
            <AgentRow
              key={entry.agent.id}
              entry={entry}
              index={index}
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
