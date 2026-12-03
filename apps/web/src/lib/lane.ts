import type { GatewayStatus } from "./useGatewayStatus";

export type LaneTone = "ok" | "busy" | "attention" | "warn" | "down" | "unknown";

export interface LaneInput {
  readonly gateway: GatewayStatus;
  readonly running: number;
  readonly queued: number;
  readonly model: string | undefined;
  /** Runs paused until the user approves or denies a tool. */
  readonly waitingApproval?: number;
}

export interface Lane {
  readonly tone: LaneTone;
  readonly label: string;
}

/** What the lane strip says about the machine right now. */
export function describeLane(input: LaneInput): Lane {
  switch (input.gateway) {
    case "unreachable":
      return {
        tone: "down",
        label: "Gateway unreachable. Check that the gateway is running.",
      };
    case "degraded":
      return {
        tone: "warn",
        label: "Gateway is running but reports a problem. Ollama or the database may be down.",
      };
    case "unknown":
      return { tone: "unknown", label: "Checking the gateway..." };
    case "ok":
      break;
  }

  const waiting = input.waitingApproval ?? 0;
  if (waiting > 0) {
    return {
      tone: "attention",
      label:
        waiting === 1
          ? "A run needs your approval."
          : `${String(waiting)} runs need your approval.`,
    };
  }

  if (input.running > 0) {
    const model = input.model === undefined ? "" : `: ${input.model}`;
    const queue = input.queued > 0 ? `, ${String(input.queued)} waiting` : "";
    return { tone: "busy", label: `Lane busy${model}${queue}` };
  }
  return {
    tone: "ok",
    label:
      input.model === undefined
        ? "Lane free. No model loaded."
        : `Lane free. ${input.model} is loaded.`,
  };
}
