import { randomUUID } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import type { ConversationRepo, ListConversationsOptions } from "@hub/core";
import {
  conversationSchema,
  createConversationInputSchema,
  updateConversationInputSchema,
  type Conversation,
  type CreateConversationInput,
  type UpdateConversationInput,
} from "@hub/shared";
import type { HubDatabase } from "../database.js";
import { conversations } from "../schema.js";
import { firstRow, parseInput, parseRow } from "./helpers.js";

type ConversationRow = typeof conversations.$inferSelect;

function mapConversationRow(row: ConversationRow): Conversation {
  return parseRow(conversationSchema, row, "Conversation");
}

export class SqliteConversationRepo implements ConversationRepo {
  private readonly db: HubDatabase;

  public constructor(db: HubDatabase) {
    this.db = db;
  }

  public async create(input: CreateConversationInput): Promise<Conversation> {
    const parsed = parseInput(createConversationInputSchema, input, "CreateConversationInput");
    const now = Date.now();
    const record: ConversationRow = {
      id: randomUUID(),
      userId: parsed.userId,
      title: parsed.title,
      model: parsed.model,
      agentId: parsed.agentId ?? null,
      createdAt: now,
      updatedAt: now,
    };
    const inserted = firstRow(this.db.insert(conversations).values(record).returning().all());
    if (inserted === undefined) {
      throw new Error("Insert returned no row");
    }
    return Promise.resolve(mapConversationRow(inserted));
  }

  public async getById(id: string): Promise<Conversation | null> {
    const row = this.db.select().from(conversations).where(eq(conversations.id, id)).get();
    return Promise.resolve(row ? mapConversationRow(row) : null);
  }

  public async list(options?: ListConversationsOptions): Promise<Conversation[]> {
    const baseQuery = options?.userId
      ? this.db
          .select()
          .from(conversations)
          .where(eq(conversations.userId, options.userId))
          .orderBy(desc(conversations.updatedAt))
      : this.db.select().from(conversations).orderBy(desc(conversations.updatedAt));

    const limit = options?.limit ?? -1;
    const offset = options?.offset ?? 0;
    const rows = baseQuery.limit(limit).offset(offset).all();
    return Promise.resolve(rows.map(mapConversationRow));
  }

  public async update(id: string, input: UpdateConversationInput): Promise<Conversation | null> {
    const parsed = parseInput(updateConversationInputSchema, input, "UpdateConversationInput");
    const updates: Partial<ConversationRow> = {
      updatedAt: Date.now(),
    };

    if (parsed.title !== undefined) {
      updates.title = parsed.title;
    }
    if (parsed.model !== undefined) {
      updates.model = parsed.model;
    }
    if (parsed.agentId !== undefined) {
      updates.agentId = parsed.agentId;
    }

    const updatedRows = this.db
      .update(conversations)
      .set(updates)
      .where(eq(conversations.id, id))
      .returning()
      .all();
    const updated = firstRow(updatedRows);
    if (updated === undefined) {
      return Promise.resolve(null);
    }
    return Promise.resolve(mapConversationRow(updated));
  }

  public async delete(id: string): Promise<boolean> {
    const deleted = this.db
      .delete(conversations)
      .where(eq(conversations.id, id))
      .returning({ id: conversations.id })
      .get();
    return Promise.resolve(deleted !== undefined);
  }
}
