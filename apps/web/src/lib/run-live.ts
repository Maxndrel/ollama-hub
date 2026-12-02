import type { RunEvent } from "./runs-api";

export interface ApprovalPromptItem {
  readonly id: number;
  readonly kind: "approval";
  readonly name: string;
  readonly args: string;
}

export interface ApprovalResultItem {
  readonly id: number;
  readonly kind: "approval_result";
  readonly name: string;
  readonly approved: boolean;
  readonly reason: string | null;
}

export type LiveItem = ApprovalPromptItem | ApprovalResultItem | BaseLiveItem;

/** The question the run is waiting on, if any. */
export function awaitingApproval(state: LiveState): ApprovalPromptItem | null {
  if (state.phase !== "streaming") {
    return null;
  }
  const last = state.items.at(-1);
  return last?.kind === "approval" ? last : null;
}

type BaseLiveItem =
  | { readonly id: number; readonly kind: "queued"; readonly position: number }
  | { readonly id: number; readonly kind: "started"; readonly expectModelLoad: boolean }
  | {
      readonly id: number;
      readonly kind: "step";
      readonly step: number;
      readonly maxSteps: number;
    }
  | { readonly id: number; readonly kind: "text"; readonly text: string }
  | {
      readonly id: number;
      readonly kind: "tool_call";
      readonly name: string;
      readonly args: string;
    }
  | {
      readonly id: number;
      readonly kind: "tool_result";
      readonly name: string;
      readonly ok: boolean;
      readonly content: string;
    };

export interface LiveState {
  readonly phase: "streaming" | "done" | "failed";
  readonly runId: string | null;
  readonly items: readonly LiveItem[];
  readonly output: string | null;
  readonly error: string | null;
}

export const INITIAL_LIVE: LiveState = {
  phase: "streaming",
  runId: null,
  items: [],
  output: null,
  error: null,
};

function appendEvent(items: readonly LiveItem[], event: RunEvent): readonly LiveItem[] {
  const id = items.length;
  const last = items.at(-1);
  switch (event.type) {
    case "queued":
      if (last?.kind === "queued") {
        return [...items.slice(0, -1), { id: last.id, kind: "queued", position: event.position }];
      }
      return [...items, { id, kind: "queued", position: event.position }];
    case "started":
      return [...items, { id, kind: "started", expectModelLoad: event.expectModelLoad }];
    case "step":
      return [...items, { id, kind: "step", step: event.step, maxSteps: event.maxSteps }];
    case "content":
      if (last?.kind === "text") {
        return [
          ...items.slice(0, -1),
          { id: last.id, kind: "text", text: last.text + event.delta },
        ];
      }
      return [...items, { id, kind: "text", text: event.delta }];
    case "tool_call":
      return [
        ...items,
        { id, kind: "tool_call", name: event.name, args: JSON.stringify(event.arguments) },
      ];
    case "tool_result":
      return [
        ...items,
        { id, kind: "tool_result", name: event.name, ok: event.ok, content: event.content },
      ];
    case "approval_required":
      return [
        ...items,
        { id, kind: "approval", name: event.name, args: JSON.stringify(event.arguments, null, 2) },
      ];
    case "approval_result":
      return [
        ...items,
        {
          id,
          kind: "approval_result",
          name: event.name,
          approved: event.approved,
          reason: event.reason ?? null,
        },
      ];
    case "run":
    case "thinking":
    case "done":
    case "error":
      return items;
  }
}

export function reduceLive(state: LiveState, event: RunEvent): LiveState {
  switch (event.type) {
    case "run":
      return { ...state, runId: event.runId };
    case "done":
      return { ...state, phase: "done", output: event.output };
    case "error":
      return { ...state, phase: "failed", error: event.message };
    default:
      return { ...state, items: appendEvent(state.items, event) };
  }
}

export function failLive(state: LiveState, message: string): LiveState {
  return { ...state, phase: "failed", error: message };
}

/** The stream ended. If no final event arrived, the viewer lost the run, not the run itself. */
export function connectionClosed(state: LiveState): LiveState {
  if (state.phase !== "streaming") {
    return state;
  }
  return failLive(
    state,
    "The connection closed before the run finished. The run may still be going: check the list.",
  );
}
