import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { StorageError, ValidationError, type Storage } from "@hub/core";
import {
  localhostUrlSchema,
  nodeCapacitySchema,
  nodeSchema,
  userSchema,
  type Node,
  type User,
} from "@hub/shared";
import { SqliteAgentRepo } from "./repos/agent-repo.js";
import { SqliteConversationRepo } from "./repos/conversation-repo.js";
import { SqliteMessageRepo } from "./repos/message-repo.js";
import { SqliteModelSettingsRepo } from "./repos/model-settings-repo.js";
import { SqliteNodeRepo } from "./repos/node-repo.js";
import { SqliteRunRepo } from "./repos/run-repo.js";
import * as schema from "./schema.js";

export type HubDatabase = BetterSQLite3Database<typeof schema>;

export interface DatabaseHandle {
  db: HubDatabase;
  sqlite: Database.Database;
  close: () => void;
}

export interface SeedDatabaseOptions {
  ollamaUrl?: string;
}

export interface SeedResult {
  defaultUser: User;
  localNode: Node;
}

export interface SetupDatabaseOptions {
  dbPath: string;
  ollamaUrl?: string;
  migrationsFolder?: string;
}

export interface SetupDatabaseResult extends DatabaseHandle {
  storage: Storage;
  seed: SeedResult;
}

const DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434";

function isInMemoryPath(dbPath: string): boolean {
  return dbPath === ":memory:" || dbPath.startsWith("file::memory:");
}

export function resolveDbPath(
  rawDbPath: string,
  baseDir = process.env.INIT_CWD ?? process.cwd(),
): string {
  if (isInMemoryPath(rawDbPath) || isAbsolute(rawDbPath)) {
    return rawDbPath;
  }
  return resolve(baseDir, rawDbPath);
}

export function openDatabase(dbPath: string): DatabaseHandle {
  if (!dbPath || dbPath.trim().length === 0) {
    throw new ValidationError("DB_PATH must be a non-empty string");
  }

  if (!isInMemoryPath(dbPath)) {
    mkdirSync(dirname(dbPath), { recursive: true });
  }

  const sqlite = new Database(dbPath);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");

  const db = drizzle(sqlite, { schema });
  return {
    db,
    sqlite,
    close: () => {
      sqlite.close();
    },
  };
}

export function pingDatabase(sqlite: Database.Database): boolean {
  try {
    sqlite.prepare("SELECT 1").get();
    return true;
  } catch {
    return false;
  }
}

export function getDefaultMigrationsFolder(): string {
  return fileURLToPath(new URL("../drizzle", import.meta.url));
}

export function migrateDatabase(db: HubDatabase, migrationsFolder?: string): void {
  const folder = migrationsFolder ?? getDefaultMigrationsFolder();
  try {
    migrate(db, { migrationsFolder: folder });
  } catch (error) {
    throw new StorageError("Failed to apply database migrations", { cause: error });
  }
}

export function seedDatabase(db: HubDatabase, options?: SeedDatabaseOptions): SeedResult {
  const rawUrl = options?.ollamaUrl ?? DEFAULT_OLLAMA_URL;
  const urlResult = localhostUrlSchema.safeParse(rawUrl);
  if (!urlResult.success) {
    throw new ValidationError(
      `Invalid OLLAMA_URL for seed: ${urlResult.error.issues.map((i) => i.message).join("; ")}`,
    );
  }
  const validatedOllamaUrl = urlResult.data;

  return db.transaction((tx) => {
    const existingUsers = tx.select().from(schema.users).limit(1).all();
    const userRow =
      existingUsers[0] ??
      tx
        .insert(schema.users)
        .values({
          id: randomUUID(),
          name: "default",
          createdAt: Date.now(),
        })
        .returning()
        .get();

    const existingNodes = tx.select().from(schema.nodes).limit(1).all();
    const nodeRow =
      existingNodes[0] ??
      tx
        .insert(schema.nodes)
        .values({
          id: randomUUID(),
          name: "local",
          baseUrl: validatedOllamaUrl,
          backendType: "ollama",
          capacity: JSON.stringify({
            vramMb: 4096,
            maxContext: 4096,
            maxParallel: 1,
          }),
          enabled: true,
          createdAt: Date.now(),
        })
        .returning()
        .get();

    const parsedCapacity = nodeCapacitySchema.parse(JSON.parse(nodeRow.capacity));
    return {
      defaultUser: userSchema.parse(userRow),
      localNode: nodeSchema.parse({
        id: nodeRow.id,
        name: nodeRow.name,
        baseUrl: nodeRow.baseUrl,
        backendType: nodeRow.backendType,
        capacity: parsedCapacity,
        enabled: nodeRow.enabled,
        createdAt: nodeRow.createdAt,
      }),
    };
  });
}

export function createSqliteStorage(db: HubDatabase, sqlite: Database.Database): Storage {
  return {
    agents: new SqliteAgentRepo(db),
    runs: new SqliteRunRepo(db),
    nodes: new SqliteNodeRepo(db),
    conversations: new SqliteConversationRepo(db),
    messages: new SqliteMessageRepo(db),
    modelSettings: new SqliteModelSettingsRepo(db),
    close: () => {
      sqlite.close();
    },
  };
}

export function setupDatabase(options: SetupDatabaseOptions): SetupDatabaseResult {
  const handle = openDatabase(options.dbPath);
  try {
    migrateDatabase(handle.db, options.migrationsFolder);
    const seedOptions: SeedDatabaseOptions =
      options.ollamaUrl !== undefined ? { ollamaUrl: options.ollamaUrl } : {};
    const seed = seedDatabase(handle.db, seedOptions);
    const storage = createSqliteStorage(handle.db, handle.sqlite);
    return {
      ...handle,
      storage,
      seed,
    };
  } catch (error) {
    handle.close();
    throw error;
  }
}
