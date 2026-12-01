import { defineConfig } from "drizzle-kit";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  dialect: "sqlite",
  schema: resolve(__dirname, "./src/schema.ts"),
  out: resolve(__dirname, "./drizzle"),
  dbCredentials: {
    url: process.env.DB_PATH ?? resolve(__dirname, "../../data/hub.db"),
  },
});
