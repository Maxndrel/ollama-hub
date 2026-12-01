import { randomUUID } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { ListMessagesOptions, MessageRepo } from "@hub/core";
import {
  createMessageInputSchema,
  inferenceMetricsSchema,
  messageSchema,
  toolCallSchema,
  updateMessageInputSchema,
  type CreateMessageInput,
  type Message,
  type UpdateMessageInput,
} from "@hub/shared";
import type { HubDatabase } from "../database.js";
import { messages } from "../schema.js";
import { firstRow, parseInput, parseJsonColumn, parseRow } from "./helpers.js";

type MessageRow = typeof messages.$inferSelect;
const toolCallsArraySchema = z.array(toolCallSchema);

function mapMessageRow(row: MessageRow): Message {
  const toolCalls =
    row.toolCalls === null
      ? null
      : parseJsonColumn(row.toolCalls, toolCallsArraySchema, "messages.tool_calls");
  const metrics =
    row.metrics === null
      ? null
      : parseJsonColumn(row.metrics, inferenceMetricsSchema, "messages.metrics");

  return parseRow(
    messageSchema,
    {
      id: row.id,
      conversationId: row.conversationId,
      role: row.role,
      content: row.content,
      thinking: row.thinking,
      toolCalls,
      toolName: row.toolName,
      metrics,
      createdAt: row.createdAt,
    },
    "Message",
  );
}

export class SqliteMessageRepo implements MessageRepo {
  private readonly db: HubDatabase;

  public constructor(db: HubDatabase) {
    this.db = db;
  }

  public async create(input: CreateMessageInput): Promise<Message> {
    const parsed = parseInput(createMessageInputSchema, input, "CreateMessageInput");
    const record: MessageRow = {
      id: randomUUID(),
      conversationId: parsed.conversationId,
      role: parsed.role,
      content: parsed.content,
      thinking: parsed.thinking ?? null,
      toolCalls: parsed.toolCalls == null ? null : JSON.stringify(parsed.toolCalls),
      toolName: parsed.toolName ?? null,
      metrics: parsed.metrics == null ? null : JSON.stringify(parsed.metrics),
      createdAt: Date.now(),
    };
    const inserted = firstRow(this.db.insert(messages).values(record).returning().all());
    if (inserted === undefined) {
      throw new Error("Insert returned no row");
    }
    return Promise.resolve(mapMessageRow(inserted));
  }

  public async getById(id: string): Promise<Message | null> {
    const row = this.db.select().from(messages).where(eq(messages.id, id)).get();
    return Promise.resolve(row ? mapMessageRow(row) : null);
  }

  public async list(options?: ListMessagesOptions): Promise<Message[]> {
    const baseQuery = options?.conversationId
      ? this.db
          .select()
          .from(messages)
          .where(eq(messages.conversationId, options.conversationId))
          .orderBy(asc(messages.createdAt))
      : this.db.select().from(messages).orderBy(asc(messages.createdAt));

    const limit = options?.limit ?? -1;
    const offset = options?.offset ?? 0;
    const rows = baseQuery.limit(limit).offset(offset).all();
    return Promise.resolve(rows.map(mapMessageRow));
  }

  public async update(id: string, input: UpdateMessageInput): Promise<Message | null> {
    const parsed = parseInput(updateMessageInputSchema, input, "UpdateMessageInput");
    const updates: Partial<MessageRow> = {};

    if (parsed.content !== undefined) {
      updates.content = parsed.content;
    }
    if (parsed.thinking !== undefined) {
      updates.thinking = parsed.thinking;
    }
    if (parsed.toolCalls !== undefined) {
      updates.toolCalls = parsed.toolCalls === null ? null : JSON.stringify(parsed.toolCalls);
    }
    if (parsed.toolName !== undefined) {
      updates.toolName = parsed.toolName;
    }
    if (parsed.metrics !== undefined) {
      updates.metrics = parsed.metrics === null ? null : JSON.stringify(parsed.metrics);
    }

    if (Object.keys(updates).length === 0) {
      return this.getById(id);
    }

    const updatedRows = this.db
      .update(messages)
      .set(updates)
      .where(eq(messages.id, id))
      .returning()
      .all();
    const updated = firstRow(updatedRows);
    if (updated === undefined) {
      return Promise.resolve(null);
    }
    return Promise.resolve(mapMessageRow(updated));
  }

  public async delete(id: string): Promise<boolean> {
    const deleted = this.db
      .delete(messages)
      .where(eq(messages.id, id))
      .returning({ id: messages.id })
      .get();
    return Promise.resolve(deleted !== undefined);
  }
}
