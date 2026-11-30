import { Hono } from "hono";

export const GATEWAY_VERSION = "0.1.0";

export function createApp(): Hono {
  const app = new Hono();

  app.get("/health", (c) => {
    return c.json({ status: "ok", version: GATEWAY_VERSION });
  });

  return app;
}
