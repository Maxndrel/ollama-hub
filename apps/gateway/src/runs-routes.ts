import type { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import type { AgentRunner, ListRunsOptions, RunRepo } from "@hub/core";
import { runStatusSchema } from "@hub/shared";
import { ApiError } from "./errors.js";
import { silentLogger, type Logger } from "./logger.js";
import { readJsonBody } from "./request-body.js";
import type { AppEnv } from "./types.js";

const DEFAULT_MAX_BODY_BYTES = 65_536;
/** Below typical proxy idle timeouts, and well inside a 30 s model load. */
const DEFAULT_HEARTBEAT_MS = 15_000;

const idParamSchema = z.object({ id: z.string().min(1).max(100) });
const startRunBodySchema = z.object({
  input: z.string().trim().min(1).max(16_000),
  priority: z.number().int().min(0).max(1000).optional(),
});
const listQuerySchema = z.object({
  status: runStatusSchema.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

const approvalBodySchema = z.object({ decision: z.enum(["approve", "deny"]) });

/** The part of the approval broker the routes need. */
export interface ApprovalDecider {
  /** Returns false when the run is not waiting for an answer. */
  decide(runId: string, approved: boolean): boolean;
}

export type RunControl = Pick<AgentRunner, "start" | "cancel">;
export type RunReader = Pick<RunRepo, "getById" | "list" | "listSteps">;

export interface RunRoutesDeps {
  readonly runner: RunControl;
  readonly runs: RunReader;
  readonly approvals?: ApprovalDecider | undefined;
  readonly logger?: Logger | undefined;
  readonly maxBodyBytes?: number | undefined;
  readonly heartbeatMs?: number | undefined;
}

function runNotFound(): ApiError {
  return new ApiError(404, "run_not_found", "Run not found");
}

export function registerRunRoutes(app: Hono<AppEnv>, deps: RunRoutesDeps): void {
  const logger = deps.logger ?? silentLogger;
  const maxBodyBytes = deps.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const heartbeatMs = deps.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;

  app.post("/api/agents/:id/runs", async (c) => {
    const { id } = idParamSchema.parse(c.req.param());
    const body = await readJsonBody(c.req.raw, startRunBodySchema, maxBodyBytes);
    // Unknown agent, oversized task and full queue all throw here, before streaming
    // starts, so they become proper HTTP errors.
    const handle = await deps.runner.start({
      agentId: id,
      input: body.input,
      priority: body.priority,
    });
    const requestId = c.get("requestId");

    c.header("X-Accel-Buffering", "no");

    return streamSSE(c, async (stream) => {
      const heartbeat = setInterval(() => {
        void stream.write(": keepalive\n\n").catch(() => undefined);
      }, heartbeatMs);
      // A disconnect only detaches this viewer. The run keeps going and is saved, so
      // it can be read later. Cancelling is an explicit act: POST /api/runs/:id/cancel.
      stream.onAbort(() => {
        clearInterval(heartbeat);
      });

      try {
        for await (const event of handle.events) {
          if (stream.aborted) {
            break;
          }
          await stream.writeSSE({ event: event.type, data: JSON.stringify(event) });
          if (event.type === "error") {
            logger.warn("run failed", { requestId, runId: handle.runId, code: event.code });
          }
        }
      } catch (error) {
        logger.warn("run stream write failed", {
          requestId,
          runId: handle.runId,
          errorMessage: error instanceof Error ? error.message : "unknown",
        });
      } finally {
        clearInterval(heartbeat);
      }
    });
  });

  app.get("/api/runs", async (c) => {
    const { status, limit, offset } = listQuerySchema.parse(c.req.query());
    const options: ListRunsOptions = {
      limit,
      offset,
      ...(status === undefined ? {} : { status }),
    };
    return c.json(await deps.runs.list(options));
  });

  app.get("/api/runs/:id", async (c) => {
    const { id } = idParamSchema.parse(c.req.param());
    const run = await deps.runs.getById(id);
    if (run === null) {
      throw runNotFound();
    }
    const steps = await deps.runs.listSteps(id);
    return c.json({ ...run, steps });
  });

  app.post("/api/runs/:id/approval", async (c) => {
    const { id } = idParamSchema.parse(c.req.param());
    const { decision } = await readJsonBody(c.req.raw, approvalBodySchema, maxBodyBytes);
    const run = await deps.runs.getById(id);
    if (run === null) {
      throw runNotFound();
    }
    if (deps.approvals?.decide(id, decision === "approve") !== true) {
      throw new ApiError(409, "no_pending_approval", "This run is not waiting for approval.");
    }
    return c.json({ decided: true });
  });

  app.post("/api/runs/:id/cancel", async (c) => {
    const { id } = idParamSchema.parse(c.req.param());
    const run = await deps.runs.getById(id);
    if (run === null) {
      throw runNotFound();
    }
    return c.json({ cancelled: deps.runner.cancel(id, "Cancelled by the user") });
  });
}
