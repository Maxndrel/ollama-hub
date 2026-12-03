import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
  type AnySQLiteColumn,
} from "drizzle-orm/sqlite-core";

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  createdAt: integer("created_at").notNull(),
});

export const nodes = sqliteTable("nodes", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  baseUrl: text("base_url").notNull(),
  backendType: text("backend_type").notNull(),
  capacity: text("capacity").notNull(),
  enabled: integer("enabled", { mode: "boolean" }).notNull(),
  createdAt: integer("created_at").notNull(),
});

export const agents = sqliteTable(
  "agents",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    slug: text("slug").notNull().unique(),
    currentVersionId: text("current_version_id").references(
      (): AnySQLiteColumn => agentVersions.id,
      { onDelete: "set null" },
    ),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [index("agents_user_id_idx").on(table.userId)],
);

export const agentVersions = sqliteTable(
  "agent_versions",
  {
    id: text("id").primaryKey(),
    agentId: text("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    model: text("model").notNull(),
    systemPrompt: text("system_prompt").notNull(),
    params: text("params").notNull(),
    tools: text("tools").notNull(),
    maxSteps: integer("max_steps").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [uniqueIndex("agent_versions_agent_version_uidx").on(table.agentId, table.version)],
);

export const conversations = sqliteTable(
  "conversations",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    model: text("model").notNull(),
    agentId: text("agent_id").references(() => agents.id, { onDelete: "set null" }),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [index("conversations_user_updated_idx").on(table.userId, table.updatedAt)],
);

export const messages = sqliteTable(
  "messages",
  {
    id: text("id").primaryKey(),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    content: text("content").notNull(),
    thinking: text("thinking"),
    toolCalls: text("tool_calls"),
    toolName: text("tool_name"),
    metrics: text("metrics"),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [index("messages_conversation_created_idx").on(table.conversationId, table.createdAt)],
);

export const runs = sqliteTable(
  "runs",
  {
    id: text("id").primaryKey(),
    agentVersionId: text("agent_version_id")
      .notNull()
      .references(() => agentVersions.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id").references(() => conversations.id, {
      onDelete: "set null",
    }),
    nodeId: text("node_id").references(() => nodes.id, { onDelete: "set null" }),
    status: text("status").notNull(),
    priority: integer("priority").notNull(),
    input: text("input").notNull(),
    output: text("output"),
    error: text("error"),
    metrics: text("metrics"),
    createdAt: integer("created_at").notNull(),
    startedAt: integer("started_at"),
    finishedAt: integer("finished_at"),
  },
  (table) => [
    index("runs_status_priority_created_idx").on(table.status, table.priority, table.createdAt),
    index("runs_conversation_idx").on(table.conversationId),
  ],
);

export const runSteps = sqliteTable(
  "run_steps",
  {
    id: text("id").primaryKey(),
    runId: text("run_id")
      .notNull()
      .references(() => runs.id, { onDelete: "cascade" }),
    idx: integer("idx").notNull(),
    type: text("type").notNull(),
    payload: text("payload").notNull(),
    durationMs: integer("duration_ms"),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [uniqueIndex("run_steps_run_idx").on(table.runId, table.idx)],
);

export const modelSettings = sqliteTable("model_settings", {
  model: text("model").primaryKey(),
  /** Null means "use the gateway default". */
  numCtx: integer("num_ctx"),
  /** Null means "use the gateway default". */
  thinkDefault: integer("think_default", { mode: "boolean" }),
  updatedAt: integer("updated_at").notNull(),
});
