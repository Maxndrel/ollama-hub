import {
  RequestAbortedError,
  type ApprovalDecision,
  type ApprovalHandler,
  type ApprovalRequest,
} from "@hub/core";

export interface ApprovalBrokerOptions {
  /** How long to wait for an answer. A timeout counts as a denial. */
  readonly timeoutMs: number;
}

/**
 * Holds the questions the agent runner asks ("may I run this write tool?") until the
 * user answers through the API, the timeout fires, or the run is cancelled.
 */
export class ApprovalBroker {
  private readonly pending = new Map<string, (decision: ApprovalDecision) => void>();
  private readonly timeoutMs: number;

  /** Pass this to the AgentRunner as `approve`. */
  public readonly handler: ApprovalHandler = (request) => this.wait(request);

  public constructor(options: ApprovalBrokerOptions) {
    this.timeoutMs = options.timeoutMs;
  }

  public has(runId: string): boolean {
    return this.pending.has(runId);
  }

  /** Answers a waiting run. Returns false if that run is not waiting. */
  public decide(runId: string, approved: boolean): boolean {
    const resolve = this.pending.get(runId);
    if (resolve === undefined) {
      return false;
    }
    resolve(approved ? { approved: true } : { approved: false, reason: "Denied by the user." });
    return true;
  }

  private wait(request: ApprovalRequest): Promise<ApprovalDecision> {
    if (request.signal.aborted) {
      return Promise.reject(new RequestAbortedError("The run was cancelled", undefined));
    }
    return new Promise<ApprovalDecision>((resolve, reject) => {
      const cleanup = (): void => {
        clearTimeout(timer);
        request.signal.removeEventListener("abort", onAbort);
        this.pending.delete(request.runId);
      };
      const onAbort = (): void => {
        cleanup();
        reject(new RequestAbortedError("The run was cancelled", undefined));
      };
      const timer = setTimeout(() => {
        cleanup();
        const seconds = Math.round(this.timeoutMs / 1000);
        resolve({ approved: false, reason: `No answer within ${String(seconds)} seconds.` });
      }, this.timeoutMs);
      request.signal.addEventListener("abort", onAbort, { once: true });
      this.pending.set(request.runId, (decision) => {
        cleanup();
        resolve(decision);
      });
    });
  }
}
