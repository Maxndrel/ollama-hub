import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { ListNodesOptions, NodeRepo } from "@hub/core";
import {
  createNodeInputSchema,
  nodeCapacitySchema,
  nodeSchema,
  updateNodeInputSchema,
  type CreateNodeInput,
  type Node,
  type UpdateNodeInput,
} from "@hub/shared";
import type { HubDatabase } from "../database.js";
import { nodes } from "../schema.js";
import { firstRow, parseInput, parseJsonColumn, parseRow } from "./helpers.js";

type NodeRow = typeof nodes.$inferSelect;

function mapNodeRow(row: NodeRow): Node {
  const capacity = parseJsonColumn(row.capacity, nodeCapacitySchema, "nodes.capacity");
  return parseRow(
    nodeSchema,
    {
      id: row.id,
      name: row.name,
      baseUrl: row.baseUrl,
      backendType: row.backendType,
      capacity,
      enabled: row.enabled,
      createdAt: row.createdAt,
    },
    "Node",
  );
}

export class SqliteNodeRepo implements NodeRepo {
  private readonly db: HubDatabase;

  public constructor(db: HubDatabase) {
    this.db = db;
  }

  public async create(input: CreateNodeInput): Promise<Node> {
    const parsed = parseInput(createNodeInputSchema, input, "CreateNodeInput");
    const record: NodeRow = {
      id: randomUUID(),
      name: parsed.name,
      baseUrl: parsed.baseUrl,
      backendType: parsed.backendType ?? "ollama",
      capacity: JSON.stringify(parsed.capacity),
      enabled: parsed.enabled ?? true,
      createdAt: Date.now(),
    };
    const inserted = firstRow(this.db.insert(nodes).values(record).returning().all());
    if (inserted === undefined) {
      throw new Error("Insert returned no row");
    }
    return Promise.resolve(mapNodeRow(inserted));
  }

  public async getById(id: string): Promise<Node | null> {
    const row = this.db.select().from(nodes).where(eq(nodes.id, id)).get();
    return Promise.resolve(row ? mapNodeRow(row) : null);
  }

  public async list(options?: ListNodesOptions): Promise<Node[]> {
    const rows = options?.enabledOnly
      ? this.db.select().from(nodes).where(eq(nodes.enabled, true)).all()
      : this.db.select().from(nodes).all();
    return Promise.resolve(rows.map(mapNodeRow));
  }

  public async update(id: string, input: UpdateNodeInput): Promise<Node | null> {
    const parsed = parseInput(updateNodeInputSchema, input, "UpdateNodeInput");
    const updates: Partial<NodeRow> = {};

    if (parsed.name !== undefined) {
      updates.name = parsed.name;
    }
    if (parsed.baseUrl !== undefined) {
      updates.baseUrl = parsed.baseUrl;
    }
    if (parsed.capacity !== undefined) {
      updates.capacity = JSON.stringify(parsed.capacity);
    }
    if (parsed.enabled !== undefined) {
      updates.enabled = parsed.enabled;
    }

    if (Object.keys(updates).length === 0) {
      return this.getById(id);
    }

    const updated = firstRow(
      this.db.update(nodes).set(updates).where(eq(nodes.id, id)).returning().all(),
    );
    if (updated === undefined) {
      return Promise.resolve(null);
    }
    return Promise.resolve(mapNodeRow(updated));
  }

  public async delete(id: string): Promise<boolean> {
    const deleted = this.db.delete(nodes).where(eq(nodes.id, id)).returning({ id: nodes.id }).get();
    return Promise.resolve(deleted !== undefined);
  }
}
