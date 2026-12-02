import type { Hono } from "hono";
import type { ToolRegistry } from "@hub/tools";
import type { AppEnv } from "./types.js";

export function registerToolRoutes(app: Hono<AppEnv>, registry: ToolRegistry): void {
  app.get("/api/tools", (c) =>
    c.json(
      registry.list().map((tool) => ({
        name: tool.name,
        description: tool.description,
        permission: tool.permission,
      })),
    ),
  );
}
