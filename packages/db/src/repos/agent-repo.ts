import { randomUUID } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import {
  ValidationError,
  type AgentRepo,
  type AgentWithVersion,
  type ListAgentsOptions,
} from "@hub/core";
import {
  agentParamsSchema,
  agentSchema,
  agentVersionSchema,
  createAgentInputSchema,
  updateAgentInputSchema,
  type AgentVersion,
  type CreateAgentInput,
  type UpdateAgentInput,
} from "@hub/shared";
import type { HubDatabase } from "../database.js";
import { agentVersions, agents } from "../schema.js";
import { firstRow, parseInput, parseJsonColumn, parseRow } from "./helpers.js";

type Tx = Parameters<Parameters<HubDatabase["transaction"]>[0]>[0];
type VersionRow = typeof agentVersions.$inferSelect;

const DEFAULT_LIST_LIMIT = 100;

export function slugify(name: string): string {
  const slug = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, 60)
    .replace(/-+$/, "");
  return slug === "" ? "agent" : slug;
}

function uniqueSlug(tx: Tx, name: string): string {
  const base = slugify(name);
  for (let attempt = 1; attempt < 1000; attempt += 1) {
    const candidate = attempt === 1 ? base : `${base}-${String(attempt)}`;
    const taken = firstRow(
      tx.select({ id: agents.id }).from(agents).where(eq(agents.slug, candidate)).all(),
    );
    if (taken === undefined) {
      return candidate;
    }
  }
  return `${base}-${randomUUID().slice(0, 8)}`;
}

function mapVersionRow(row: VersionRow): AgentVersion {
  return parseRow(
    agentVersionSchema,
    {
      id: row.id,
      agentId: row.agentId,
      version: row.version,
      model: row.model,
      systemPrompt: row.systemPrompt,
      params: parseJsonColumn(row.params, agentParamsSchema, "agent_versions.params"),
      tools: parseJsonColumn(row.tools, agentVersionSchema.shape.tools, "agent_versions.tools"),
      maxSteps: row.maxSteps,
      createdAt: row.createdAt,
    },
    "AgentVersion",
  );
}

function loadVersion(tx: Tx, id: string): AgentVersion | null {
  const row = firstRow(tx.select().from(agentVersions).where(eq(agentVersions.id, id)).all());
  return row === undefined ? null : mapVersionRow(row);
}

function loadAgent(tx: Tx, id: string): AgentWithVersion | null {
  const row = firstRow(tx.select().from(agents).where(eq(agents.id, id)).all());
  if (row === undefined) {
    return null;
  }
  const agent = parseRow(agentSchema, row, "Agent");
  const version = agent.currentVersionId === null ? null : loadVersion(tx, agent.currentVersionId);
  return { agent, version };
}

interface VersionFields {
  readonly model: string;
  readonly systemPrompt: string;
  readonly params: unknown;
  readonly tools: readonly string[];
  readonly maxSteps: number;
}

function fingerprint(fields: VersionFields): string {
  return JSON.stringify([
    fields.model,
    fields.systemPrompt,
    fields.params,
    fields.tools,
    fields.maxSteps,
  ]);
}

export class SqliteAgentRepo implements AgentRepo {
  private readonly db: HubDatabase;

  public constructor(db: HubDatabase) {
    this.db = db;
  }

  public async create(input: CreateAgentInput): Promise<AgentWithVersion> {
    const parsed = parseInput(createAgentInputSchema, input, "CreateAgentInput");
    const result = this.db.transaction((tx) => {
      const now = Date.now();
      const agentId = randomUUID();
      const versionId = randomUUID();
      tx.insert(agents)
        .values({
          id: agentId,
          userId: parsed.userId,
          name: parsed.name,
          slug: uniqueSlug(tx, parsed.name),
          currentVersionId: null,
          createdAt: now,
        })
        .run();
      const versionRecord: typeof agentVersions.$inferInsert = {
        id: versionId,
        agentId,
        version: 1,
        model: parsed.model,
        systemPrompt: parsed.systemPrompt,
        params: JSON.stringify(parsed.params),
        tools: JSON.stringify(parsed.tools),
        maxSteps: parsed.maxSteps,
        createdAt: now,
      };
      tx.insert(agentVersions).values(versionRecord).run();
      tx.update(agents).set({ currentVersionId: versionId }).where(eq(agents.id, agentId)).run();
      return loadAgent(tx, agentId);
    });
    if (result === null) {
      throw new Error("Agent was not found after insert");
    }
    return Promise.resolve(result);
  }

  public async getById(id: string): Promise<AgentWithVersion | null> {
    return Promise.resolve(this.db.transaction((tx) => loadAgent(tx, id)));
  }

  public async list(options?: ListAgentsOptions): Promise<AgentWithVersion[]> {
    const limit = options?.limit ?? DEFAULT_LIST_LIMIT;
    const offset = options?.offset ?? 0;
    const result = this.db.transaction((tx) => {
      const rows = tx
        .select({ id: agents.id })
        .from(agents)
        .where(options?.userId === undefined ? undefined : eq(agents.userId, options.userId))
        .orderBy(desc(agents.createdAt))
        .limit(limit)
        .offset(offset)
        .all();
      const items: AgentWithVersion[] = [];
      for (const row of rows) {
        const item = loadAgent(tx, row.id);
        if (item !== null) {
          items.push(item);
        }
      }
      return items;
    });
    return Promise.resolve(result);
  }

  public async update(id: string, input: UpdateAgentInput): Promise<AgentWithVersion | null> {
    const parsed = parseInput(updateAgentInputSchema, input, "UpdateAgentInput");
    const result = this.db.transaction((tx) => {
      const current = loadAgent(tx, id);
      if (current === null) {
        return null;
      }
      if (parsed.name !== undefined && parsed.name !== current.agent.name) {
        tx.update(agents).set({ name: parsed.name }).where(eq(agents.id, id)).run();
      }

      const touchesVersion =
        parsed.model !== undefined ||
        parsed.systemPrompt !== undefined ||
        parsed.params !== undefined ||
        parsed.tools !== undefined ||
        parsed.maxSteps !== undefined;

      if (touchesVersion) {
        const base = current.version;
        if (base === null) {
          throw new ValidationError("Agent has no current version to update from");
        }
        const merged: VersionFields = {
          model: parsed.model ?? base.model,
          systemPrompt: parsed.systemPrompt ?? base.systemPrompt,
          params: parsed.params ?? base.params,
          tools: parsed.tools ?? base.tools,
          maxSteps: parsed.maxSteps ?? base.maxSteps,
        };
        if (fingerprint(merged) !== fingerprint(base)) {
          const latest = firstRow(
            tx
              .select({ version: agentVersions.version })
              .from(agentVersions)
              .where(eq(agentVersions.agentId, id))
              .orderBy(desc(agentVersions.version))
              .limit(1)
              .all(),
          );
          const versionId = randomUUID();
          tx.insert(agentVersions)
            .values({
              id: versionId,
              agentId: id,
              version: (latest?.version ?? 0) + 1,
              model: merged.model,
              systemPrompt: merged.systemPrompt,
              params: JSON.stringify(merged.params),
              tools: JSON.stringify(merged.tools),
              maxSteps: merged.maxSteps,
              createdAt: Date.now(),
            })
            .run();
          tx.update(agents).set({ currentVersionId: versionId }).where(eq(agents.id, id)).run();
        }
      }
      return loadAgent(tx, id);
    });
    return Promise.resolve(result);
  }

  public async listVersions(agentId: string): Promise<AgentVersion[]> {
    const rows = this.db
      .select()
      .from(agentVersions)
      .where(eq(agentVersions.agentId, agentId))
      .orderBy(desc(agentVersions.version))
      .all();
    return Promise.resolve(rows.map(mapVersionRow));
  }

  public async delete(id: string): Promise<boolean> {
    const deleted = firstRow(
      this.db.delete(agents).where(eq(agents.id, id)).returning({ id: agents.id }).all(),
    );
    return Promise.resolve(deleted !== undefined);
  }
}
