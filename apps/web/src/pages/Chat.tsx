import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ConversationList } from "../components/ConversationList";
import { Icon } from "../components/Icon";
import { buttonClass, FIELD } from "../components/ui";
import { ApiError } from "../lib/api";
import { getConversation, streamChat, type StoredMessage, type StreamEvent } from "../lib/chat-api";
import { listModels } from "../lib/models-api";

interface ChatMessage {
  readonly key: string;
  readonly role: "user" | "assistant";
  readonly content: string;
  readonly stopped: boolean;
  readonly tokensPerSecond: number | null;
}

type Phase = "idle" | "queued" | "starting" | "generating";

const PHASE_LABEL: Record<Phase, string> = {
  idle: "",
  queued: "Waiting in the queue…",
  starting: "Loading the model…",
  generating: "Generating…",
};

const STARTERS = [
  "What can you help me with?",
  "Explain this error message to me in plain words.",
  "Draft a polite email declining a meeting.",
] as const;

function describeError(caught: unknown): string {
  if (caught instanceof ApiError) {
    return caught.message;
  }
  return "Something went wrong. Try again.";
}

function isAbort(caught: unknown): boolean {
  return caught instanceof DOMException && caught.name === "AbortError";
}

function readTokensPerSecond(event: StreamEvent): number | null {
  const metrics = event["metrics"];
  if (
    typeof metrics === "object" &&
    metrics !== null &&
    "tokensPerSecond" in metrics &&
    typeof metrics.tokensPerSecond === "number"
  ) {
    return metrics.tokensPerSecond;
  }
  return null;
}

function fromStored(messages: readonly StoredMessage[]): ChatMessage[] {
  const result: ChatMessage[] = [];
  messages.forEach((message, index) => {
    if (message.role !== "user" && message.role !== "assistant") {
      return;
    }
    result.push({
      key: `h${index}`,
      role: message.role,
      content: message.content,
      stopped: message.role === "assistant" && message.metrics === null,
      tokensPerSecond: null,
    });
  });
  return result;
}

function Thinking({ label }: { readonly label: string }): React.ReactNode {
  return (
    <span className="flex items-center gap-2.5 text-sm text-slate-300">
      <span aria-hidden="true" className="flex gap-1">
        {[0, 1, 2].map((dot) => (
          <span
            key={dot}
            className="h-1.5 w-1.5 rounded-full bg-ember motion-safe:animate-bounce"
            style={{ animationDelay: `${String(dot * 150)}ms` }}
          />
        ))}
      </span>
      {label}
    </span>
  );
}

export function Chat(): React.ReactNode {
  const { conversationId } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [listOpen, setListOpen] = useState(false);
  const [model, setModel] = useState("");
  const [think, setThink] = useState(false);
  const modelsQuery = useQuery({ queryKey: ["models"], queryFn: listModels, staleTime: 15_000 });
  const models = modelsQuery.data?.models ?? [];
  const picked = models.find((entry) => entry.name === model);
  const thinkNow = think && picked?.supportsThinking !== false;

  const abortRef = useRef<AbortController | null>(null);
  const streamingIdRef = useRef<string | null>(null);
  const keyCounter = useRef(0);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const makeMessage = useCallback((role: "user" | "assistant", content: string): ChatMessage => {
    keyCounter.current += 1;
    return { key: `m${keyCounter.current}`, role, content, stopped: false, tokensPerSecond: null };
  }, []);

  // Load history when the route changes, unless we are the ones streaming into it.
  useEffect(() => {
    if (conversationId !== undefined && conversationId === streamingIdRef.current) {
      return;
    }
    abortRef.current?.abort();
    abortRef.current = null;
    setPhase("idle");
    setError(null);

    if (conversationId === undefined) {
      setMessages([]);
      return;
    }

    let cancelled = false;
    getConversation(conversationId)
      .then((detail) => {
        if (!cancelled) {
          setMessages(fromStored(detail.messages));
          const stored = detail.conversation["model"];
          if (typeof stored === "string") {
            setModel(stored);
          }
        }
      })
      .catch((caught: unknown) => {
        if (!cancelled) {
          setError(describeError(caught));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [conversationId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [messages]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const send = useCallback(
    async (text: string) => {
      const controller = new AbortController();
      abortRef.current = controller;
      const streamed: { id: string | null } = { id: null };

      setError(null);
      setPhase("queued");
      setMessages((previous) => [
        ...previous,
        makeMessage("user", text),
        makeMessage("assistant", ""),
      ]);

      const updateLast = (change: (message: ChatMessage) => ChatMessage): void => {
        setMessages((previous) =>
          previous.map((message, index) =>
            index === previous.length - 1 ? change(message) : message,
          ),
        );
      };

      const onEvent = (event: StreamEvent): void => {
        if (event.type === "started") {
          setPhase("starting");
        } else if (event.type === "content" && typeof event["delta"] === "string") {
          const delta = event["delta"];
          setPhase("generating");
          updateLast((message) => ({ ...message, content: message.content + delta }));
        } else if (event.type === "done") {
          const tokensPerSecond = readTokensPerSecond(event);
          updateLast((message) => ({ ...message, tokensPerSecond }));
        } else if (event.type === "error") {
          const message = event["message"];
          setError(typeof message === "string" ? message : "The model reported an error.");
        }
      };

      try {
        await streamChat({
          message: text,
          conversationId: conversationId ?? null,
          model: model === "" ? undefined : model,
          think: thinkNow ? true : undefined,
          signal: controller.signal,
          onResponse: (id) => {
            if (conversationId === undefined && id !== null) {
              streamed.id = id;
              streamingIdRef.current = id;
              void navigate(`/chat/${id}`, { replace: true });
            }
          },
          onEvent,
        });
      } catch (caught) {
        if (abortRef.current === controller) {
          if (isAbort(caught)) {
            updateLast((message) => ({ ...message, stopped: true }));
          } else {
            setError(describeError(caught));
          }
        }
      } finally {
        if (streamingIdRef.current === streamed.id) {
          streamingIdRef.current = null;
        }
        if (abortRef.current === controller) {
          abortRef.current = null;
          setPhase("idle");
        }
        void queryClient.invalidateQueries({ queryKey: ["conversations"] });
      }
    },
    [conversationId, makeMessage, model, navigate, queryClient, thinkNow],
  );

  const busy = phase !== "idle";

  function submit(): void {
    const text = draft.trim();
    if (text === "" || busy) {
      return;
    }
    setDraft("");
    void send(text);
  }

  function onSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    submit();
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  }

  return (
    <div className="flex h-[calc(100dvh-10rem)] flex-col gap-3 md:h-[calc(100dvh-7.5rem)] md:flex-row md:gap-4">
      <button
        type="button"
        aria-expanded={listOpen}
        onClick={() => {
          setListOpen((open) => !open);
        }}
        className={`${buttonClass("secondary")} justify-between md:hidden`}
      >
        <span className="flex items-center gap-2">
          <Icon name="history" className="h-4 w-4" />
          Conversations
        </span>
        <Icon
          name="chevron"
          className={`h-4 w-4 transition-transform ${listOpen ? "rotate-180" : ""}`}
        />
      </button>
      <div className={`${listOpen ? "block" : "hidden"} md:block`}>
        <ConversationList
          activeId={conversationId}
          onPick={() => {
            setListOpen(false);
          }}
        />
      </div>

      <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-rule bg-panel/60 backdrop-blur-sm">
        <div className="flex-1 space-y-5 overflow-y-auto p-4 md:p-6">
          {messages.length === 0 && !busy && (
            <div className="rise mx-auto flex h-full max-w-md flex-col items-center justify-center gap-5 text-center">
              <span className="grid h-16 w-16 place-items-center rounded-3xl bg-ember/15 text-ember ring-1 ring-ember/30">
                <Icon name="sparkles" className="h-8 w-8" />
              </span>
              <div className="space-y-1">
                <h1 className="text-2xl font-semibold">Ask something to start a conversation.</h1>
                <p className="font-serif text-slate-300">Your messages stay on this machine.</p>
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                {STARTERS.map((starter) => (
                  <button
                    key={starter}
                    type="button"
                    onClick={() => {
                      setDraft(starter);
                    }}
                    className="rounded-full border border-rule bg-raised/60 px-3.5 py-1.5 text-sm text-slate-200 transition hover:border-ember/60 hover:text-paper"
                  >
                    {starter}
                  </button>
                ))}
              </div>
            </div>
          )}
          {messages.map((message, index) => {
            const isLast = index === messages.length - 1;
            const isUser = message.role === "user";
            const waiting = busy && isLast && !isUser && message.content === "";
            const streamingNow = busy && isLast && !isUser && message.content !== "";
            return (
              <div
                key={message.key}
                className={`rise flex gap-3 ${isUser ? "justify-end" : "justify-start"}`}
              >
                {isUser ? null : (
                  <span className="mt-1 grid h-8 w-8 shrink-0 place-items-center rounded-full bg-ember/15 text-ember ring-1 ring-ember/30">
                    <Icon name="cpu" className="h-4 w-4" />
                  </span>
                )}
                <div
                  className={`max-w-[88%] rounded-2xl px-4 py-3 md:max-w-[75%] ${
                    isUser
                      ? "rounded-br-md bg-gradient-to-br from-ember to-gold text-ink"
                      : "rounded-bl-md border border-rule bg-raised/70"
                  }`}
                >
                  {waiting ? (
                    <Thinking label={PHASE_LABEL[phase]} />
                  ) : (
                    <p
                      className={`break-words whitespace-pre-wrap ${
                        isUser
                          ? "text-sm font-medium"
                          : "max-w-[68ch] font-serif text-base leading-relaxed"
                      }`}
                    >
                      {message.content}
                      {streamingNow ? (
                        <span
                          aria-hidden="true"
                          className="ml-1 inline-block h-4 w-1.5 translate-y-0.5 rounded-sm bg-ember motion-safe:animate-pulse"
                        />
                      ) : null}
                    </p>
                  )}
                  {(message.stopped || message.tokensPerSecond !== null) && (
                    <p className="mt-2 flex gap-3 text-xs text-slate-400">
                      {message.stopped ? <span>stopped early</span> : null}
                      {message.tokensPerSecond !== null ? (
                        <span>{message.tokensPerSecond.toFixed(1)} tok/s</span>
                      ) : null}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
          <div ref={bottomRef} />
        </div>

        {error !== null && (
          <p role="alert" className="mx-4 mb-2 rounded-xl bg-flare/15 p-3 text-sm text-flare">
            {error}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-rule px-3 pt-3 text-xs text-slate-300">
          <label className="flex items-center gap-2">
              <span>Model</span>
              <select
                value={model}
                disabled={busy}
                onChange={(event) => {
                  setModel(event.target.value);
                }}
                className="rounded-lg border border-rule bg-ink/70 px-2 py-1.5 text-sm text-paper focus:border-ember focus:outline-none"
              >
                <option value="">Default</option>
                {models.map((entry) => (
                  <option key={entry.name} value={entry.name}>
                    {entry.name}
                  </option>
                ))}
              </select>
            </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={thinkNow}
              disabled={busy || picked?.supportsThinking === false}
              onChange={(event) => {
                setThink(event.target.checked);
              }}
            />
            Think (slower)
          </label>
          {picked?.supportsTools === false ? <span className="text-gold">No tool support</span> : null}
          {picked !== undefined && !picked.running ? (
            <span className="text-slate-400">Not loaded: the first reply waits for a model load.</span>
          ) : null}
        </div>

        <form onSubmit={onSubmit} className="flex items-end gap-2 p-3">
          <textarea
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value);
            }}
            onKeyDown={onKeyDown}
            rows={2}
            placeholder="Message (Enter to send, Shift+Enter for a new line)"
            className={`${FIELD} resize-none`}
          />
          {busy ? (
            <button
              type="button"
              onClick={() => {
                abortRef.current?.abort();
              }}
              className={`${buttonClass("secondary")} min-h-11 border-flare/60 text-flare`}
            >
              <Icon name="stop" className="h-4 w-4" />
              <span className="sr-only sm:not-sr-only">Stop</span>
            </button>
          ) : (
            <button
              type="submit"
              disabled={draft.trim() === ""}
              className={`${buttonClass("primary")} min-h-11`}
            >
              <Icon name="send" className="h-4 w-4" />
              <span className="sr-only sm:not-sr-only">Send</span>
            </button>
          )}
        </form>
      </section>
    </div>
  );
}
