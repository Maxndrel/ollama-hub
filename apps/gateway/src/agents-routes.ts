import type { Hono } from "hono";
import { z } from "zod";
import type { AgentRepo } from "@hub/core";
import type { ToolRegistry } from "@hub/tools";
import { createAgentInputSchema, entityIdSchema, updateAgentInputSchema } from "@hub/shared";
import { ApiError } from "./errors.js";
import { readJsonBody } from "./request-body.js";
import type { AppEnv } from "./types.js";

const DEFAULT_MAX_BODY_BYTES = 65_536;

const idParamSchema = z.object({ id: entityIdSchema });
const pageQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});
/** The owner always comes from the server, never from the request. */
const createBodySchema = createAgentInputSchema.omit({ userId: true });

export interface AgentRoutesDeps {
  readonly agents: AgentRepo;
  readonly userId: string;
  /** When set, tool names on create and update must exist in the registry. */
  readonly tools?: ToolRegistry | undefined;
  readonly maxBodyBytes?: number | undefined;
}

function notFound(): ApiError {
  return new ApiError(404, "agent_not_found", "Agent not found");
}

export function registerAgentRoutes(app: Hono<AppEnv>, deps: AgentRoutesDeps): void {
  const maxBodyBytes = deps.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;

  function checkTools(names: readonly string[] | undefined): void {
    if (deps.tools === undefined || names === undefined) {
      return;
    }
    const unknown = deps.tools.unknownNames(names);
    if (unknown.length > 0) {
      throw new ApiError(400, "unknown_tool", `Unknown tool: ${unknown.join(", ")}`);
    }
  }

  app.get("/api/agents", async (c) => {
    const { limit, offset } = pageQuerySchema.parse(c.req.query());
    return c.json(await deps.agents.list({ userId: deps.userId, limit, offset }));
  });

  app.post("/api/agents", async (c) => {
    const body = await readJsonBody(c.req.raw, z.unknown(), maxBodyBytes);
    const parsed = createBodySchema.safeParse(body);
    if (!parsed.success) {
      throw parsed.error;
    }
    checkTools(parsed.data.tools);
    const created = await deps.agents.create({ ...parsed.data, userId: deps.userId });
    return c.json(created, 201);
  });

  app.get("/api/agents/:id", async (c) => {
    const { id } = idParamSchema.parse(c.req.param());
    const found = await deps.agents.getById(id);
    if (found === null) {
      throw notFound();
    }
    return c.json(found);
  });

  app.put("/api/agents/:id", async (c) => {
    const { id } = idParamSchema.parse(c.req.param());
    const body = await readJsonBody(c.req.raw, z.unknown(), maxBodyBytes);
    const parsed = updateAgentInputSchema.safeParse(body);
    if (!parsed.success) {
      throw parsed.error;
    }
    checkTools(parsed.data.tools);
    const updated = await deps.agents.update(id, parsed.data);
    if (updated === null) {
      throw notFound();
    }
    return c.json(updated);
  });

  app.get("/api/agents/:id/versions", async (c) => {
    const { id } = idParamSchema.parse(c.req.param());
    if ((await deps.agents.getById(id)) === null) {
      throw notFound();
    }
    return c.json(await deps.agents.listVersions(id));
  });

  app.delete("/api/agents/:id", async (c) => {
    const { id } = idParamSchema.parse(c.req.param());
    if (!(await deps.agents.delete(id))) {
      throw notFound();
    }
    return c.body(null, 204);
  });
}
