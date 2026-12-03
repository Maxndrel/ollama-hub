export const DB_VERSION = "0.1.0";

export * as schema from "./schema.js";
export {
  agentVersions,
  agents,
  conversations,
  messages,
  modelSettings,
  nodes,
  runSteps,
  runs,
  users,
} from "./schema.js";

export {
  createSqliteStorage,
  getDefaultMigrationsFolder,
  migrateDatabase,
  openDatabase,
  pingDatabase,
  resolveDbPath,
  seedDatabase,
  setupDatabase,
  type DatabaseHandle,
  type HubDatabase,
  type SeedDatabaseOptions,
  type SeedResult,
  type SetupDatabaseOptions,
  type SetupDatabaseResult,
} from "./database.js";

export { SqliteAgentRepo, slugify } from "./repos/agent-repo.js";
export { SqliteConversationRepo } from "./repos/conversation-repo.js";
export { SqliteMessageRepo } from "./repos/message-repo.js";
export { SqliteModelSettingsRepo } from "./repos/model-settings-repo.js";
export { SqliteNodeRepo } from "./repos/node-repo.js";
export { SqliteRunRepo } from "./repos/run-repo.js";
