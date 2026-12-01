import { useQueryClient } from "@tanstack/react-query";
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
import { ApiError } from "../lib/api";
import { getConversation, streamChat, type StoredMessage, type StreamEvent } from "../lib/chat-api";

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

export function Chat(): React.ReactNode {
  const { conversationId } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");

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
    [conversationId, makeMessage, navigate, queryClient],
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
    <div className="flex h-[calc(100dvh-7rem)] flex-col gap-4 md:h-[calc(100dvh-4rem)] md:flex-row">
      <ConversationList activeId={conversationId} />

      <section className="flex min-h-0 flex-1 flex-col rounded-lg border border-slate-800 bg-slate-900">
        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {messages.length === 0 && !busy && (
            <p className="text-sm text-slate-400">Ask something to start a conversation.</p>
          )}
          {messages.map((message, index) => {
            const isLast = index === messages.length - 1;
            const waiting =
              busy && isLast && message.role === "assistant" && message.content === "";
            return (
              <div
                key={message.key}
                className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}
              >
                <div
                  className={`max-w-[85%] rounded-lg px-3 py-2 text-sm ${
                    message.role === "user" ? "bg-sky-600 text-white" : "bg-slate-800"
                  }`}
                >
                  {waiting ? (
                    <span className="animate-pulse text-slate-400">{PHASE_LABEL[phase]}</span>
                  ) : (
                    <p className="break-words whitespace-pre-wrap">{message.content}</p>
                  )}
                  {(message.stopped || message.tokensPerSecond !== null) && (
                    <p className="mt-1 text-xs text-slate-400">
                      {message.stopped ? "stopped early" : ""}
                      {message.tokensPerSecond !== null
                        ? `${message.tokensPerSecond.toFixed(1)} tok/s`
                        : ""}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
          <div ref={bottomRef} />
        </div>

        {error !== null && <p className="px-4 pb-2 text-sm text-red-400">{error}</p>}

        <form onSubmit={onSubmit} className="flex gap-2 border-t border-slate-800 p-3">
          <textarea
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value);
            }}
            onKeyDown={onKeyDown}
            rows={2}
            placeholder="Message (Enter to send, Shift+Enter for a new line)"
            className="flex-1 resize-none rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
          />
          {busy ? (
            <button
              type="button"
              onClick={() => {
                abortRef.current?.abort();
              }}
              className="self-end rounded bg-red-500 px-4 py-2 text-sm font-medium text-white"
            >
              Stop
            </button>
          ) : (
            <button
              type="submit"
              disabled={draft.trim() === ""}
              className="self-end rounded bg-sky-500 px-4 py-2 text-sm font-medium text-slate-950 disabled:opacity-50"
            >
              Send
            </button>
          )}
        </form>
      </section>
    </div>
  );
}
