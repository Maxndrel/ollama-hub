import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { parseGatewayEnv } from "./env.js";

const env = parseGatewayEnv(process.env);
const app = createApp();

serve(
  {
    fetch: app.fetch,
    hostname: "127.0.0.1",
    port: env.GATEWAY_PORT,
  },
  (info) => {
    console.log(`ollama-hub gateway listening on http://${info.address}:${String(info.port)}`);
  },
);
