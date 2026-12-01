import { resolveDbPath, setupDatabase } from "./database.js";

const rawDbPath = process.env.DB_PATH ?? "./data/hub.db";
const resolvedDbPath = resolveDbPath(rawDbPath);
const ollamaUrl = process.env.OLLAMA_URL ?? "http://127.0.0.1:11434";

const result = setupDatabase({
  dbPath: resolvedDbPath,
  ollamaUrl,
});

console.log(
  `Database migrated and seeded at ${resolvedDbPath} (user=${result.seed.defaultUser.id}, node=${result.seed.localNode.id})`,
);
result.close();
