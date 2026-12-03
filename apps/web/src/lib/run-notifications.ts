import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { isActiveStatus, listRuns, type RunStatus, type RunSummary } from "./runs-api";

export type NoticeKind = "approval" | "succeeded" | "failed";

export interface RunNotice {
  readonly runId: string;
  readonly kind: NoticeKind;
  readonly input: string;
}

export type SeenRuns = ReadonlyMap<string, RunStatus>;

export interface DiffResult {
  readonly notices: readonly RunNotice[];
  readonly next: SeenRuns;
}

export const ACTIVE_POLL_MS = 2_000;
export const IDLE_POLL_MS = 5_000;
const BODY_MAX = 100;

function finishedKind(status: RunStatus): "succeeded" | "failed" | null {
  return status === "succeeded" || status === "failed" ? status : null;
}

/**
 * Compare the latest run list with the statuses seen last time.
 * The first call (previous === null) only records a baseline, so runs that
 * already existed never notify.
 */
export function diffRuns(previous: SeenRuns | null, runs: readonly RunSummary[]): DiffResult {
  const next = new Map<string, RunStatus>();
  for (const run of runs) {
    next.set(run.id, run.status);
  }
  if (previous === null) {
    return { notices: [], next };
  }

  const notices: RunNotice[] = [];
  for (const run of runs) {
    const before = previous.get(run.id);
    if (before === run.status) {
      continue;
    }
    if (run.status === "waiting_approval") {
      notices.push({ runId: run.id, kind: "approval", input: run.input });
      continue;
    }
    const finished = finishedKind(run.status);
    if (finished !== null && (before === undefined || isActiveStatus(before))) {
      notices.push({ runId: run.id, kind: finished, input: run.input });
    }
  }
  return { notices, next };
}

const TITLES: Record<NoticeKind, string> = {
  approval: "Approval needed",
  succeeded: "Run finished",
  failed: "Run failed",
};

export function noticeText(notice: RunNotice): { readonly title: string; readonly body: string } {
  const body =
    notice.input.length > BODY_MAX ? `${notice.input.slice(0, BODY_MAX)}...` : notice.input;
  return { title: TITLES[notice.kind], body };
}

/** Shows an OS notification. Does nothing when notifications are unsupported or not allowed. */
export function showNotice(notice: RunNotice, onOpen: (runId: string) => void): void {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") {
    return;
  }
  const { title, body } = noticeText(notice);
  try {
    const shown = new Notification(title, {
      body,
      tag: `run-${notice.runId}-${notice.kind}`,
      icon: "/icons/icon-192.png",
    });
    shown.onclick = () => {
      window.focus();
      onOpen(notice.runId);
      shown.close();
    };
  } catch {
    // Some platforms (for example Chrome on Android) only allow notifications from a service worker.
  }
}

function pageIsInView(): boolean {
  return document.visibilityState === "visible" && document.hasFocus();
}

/** Watches the run list and notifies when the hub window is not in front. */
export function useRunNotifications(enabled: boolean): void {
  const navigate = useNavigate();
  const seen = useRef<SeenRuns | null>(null);
  const runs = useQuery({
    queryKey: ["runs"],
    queryFn: listRuns,
    enabled,
    refetchInterval: (query) => {
      const data = query.state.data;
      return data !== undefined && data.some((run) => isActiveStatus(run.status))
        ? ACTIVE_POLL_MS
        : IDLE_POLL_MS;
    },
    // Without this, React Query stops polling while the tab is in the background.
    refetchIntervalInBackground: true,
  });
  const data = runs.data;

  useEffect(() => {
    if (!enabled || data === undefined) {
      return;
    }
    const { notices, next } = diffRuns(seen.current, data);
    seen.current = next;
    if (pageIsInView()) {
      return;
    }
    for (const notice of notices) {
      showNotice(notice, (runId) => {
        void navigate(`/runs/${runId}`);
      });
    }
  }, [enabled, data, navigate]);
}
