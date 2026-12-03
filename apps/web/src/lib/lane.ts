import type { GatewayStatus } from "./useGatewayStatus";

export type LaneTone = "ok" | "busy" | "warn" | "down" | "unknown";

export interface LaneInput {
  readonly gateway: GatewayStatus;
  readonly running: number;
  readonly queued: number;
  readonly model: string | undefined;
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

  if (input.running > 0) {
    const model = input.model === undefined ? "" : `: ${input.model}`;
    const waiting = input.queued > 0 ? `, ${String(input.queued)} waiting` : "";
    return { tone: "busy", label: `Lane busy${model}${waiting}` };
  }
  return {
    tone: "ok",
    label:
      input.model === undefined ? "Lane free. No model loaded." : `Lane free. ${input.model} is loaded.`,
  };
}
