import { randomUUID } from "node:crypto";
import { asc, desc, eq, inArray } from "drizzle-orm";
import type { ListRunsOptions, RunRepo } from "@hub/core";
import {
  createRunInputSchema,
  createRunStepInputSchema,
  inferenceMetricsSchema,
  jsonValueSchema,
  runSchema,
  runStepSchema,
  updateRunInputSchema,
  type CreateRunInput,
  type CreateRunStepInput,
  type Run,
  type RunStep,
  type UpdateRunInput,
} from "@hub/shared";
import type { HubDatabase } from "../database.js";
import { runSteps, runs } from "../schema.js";
import { firstRow, parseInput, parseJsonColumn, parseRow } from "./helpers.js";

type RunRow = typeof runs.$inferSelect;
type RunStepRow = typeof runSteps.$inferSelect;

const DEFAULT_LIST_LIMIT = 50;
const UNFINISHED = ["queued", "running", "waiting_approval"];

function mapRunRow(row: RunRow): Run {
  return parseRow(
    runSchema,
    {
      id: row.id,
      agentVersionId: row.agentVersionId,
      conversationId: row.conversationId,
      nodeId: row.nodeId,
      status: row.status,
      priority: row.priority,
      input: row.input,
      output: row.output,
      error: row.error,
      metrics:
        row.metrics === null
          ? null
          : parseJsonColumn(row.metrics, inferenceMetricsSchema, "runs.metrics"),
      createdAt: row.createdAt,
      startedAt: row.startedAt,
      finishedAt: row.finishedAt,
    },
    "Run",
  );
}

function mapStepRow(row: RunStepRow): RunStep {
  return parseRow(
    runStepSchema,
    {
      id: row.id,
      runId: row.runId,
      idx: row.idx,
      type: row.type,
      payload: parseJsonColumn(row.payload, jsonValueSchema, "run_steps.payload"),
      durationMs: row.durationMs,
      createdAt: row.createdAt,
    },
    "RunStep",
  );
}

export class SqliteRunRepo implements RunRepo {
  private readonly db: HubDatabase;

  public constructor(db: HubDatabase) {
    this.db = db;
  }

  public async create(input: CreateRunInput): Promise<Run> {
    const parsed = parseInput(createRunInputSchema, input, "CreateRunInput");
    const record: RunRow = {
      id: randomUUID(),
      agentVersionId: parsed.agentVersionId,
      conversationId: null,
      nodeId: null,
      status: "queued",
      priority: parsed.priority,
      input: parsed.input,
      output: null,
      error: null,
      metrics: null,
      createdAt: Date.now(),
      startedAt: null,
      finishedAt: null,
    };
    const inserted = firstRow(this.db.insert(runs).values(record).returning().all());
    if (inserted === undefined) {
      throw new Error("Insert returned no row");
    }
    return Promise.resolve(mapRunRow(inserted));
  }

  public async getById(id: string): Promise<Run | null> {
    const row = firstRow(this.db.select().from(runs).where(eq(runs.id, id)).all());
    return Promise.resolve(row === undefined ? null : mapRunRow(row));
  }

  public async list(options?: ListRunsOptions): Promise<Run[]> {
    const rows = this.db
      .select()
      .from(runs)
      .where(options?.status === undefined ? undefined : eq(runs.status, options.status))
      .orderBy(desc(runs.createdAt))
      .limit(options?.limit ?? DEFAULT_LIST_LIMIT)
      .offset(options?.offset ?? 0)
      .all();
    return Promise.resolve(rows.map(mapRunRow));
  }

  public async update(id: string, input: UpdateRunInput): Promise<Run | null> {
    const parsed = parseInput(updateRunInputSchema, input, "UpdateRunInput");
    const updates: Partial<RunRow> = {};
    if (parsed.status !== undefined) {
      updates.status = parsed.status;
    }
    if (parsed.nodeId !== undefined) {
      updates.nodeId = parsed.nodeId;
    }
    if (parsed.output !== undefined) {
      updates.output = parsed.output;
    }
    if (parsed.error !== undefined) {
      updates.error = parsed.error;
    }
    if (parsed.metrics !== undefined) {
      updates.metrics = parsed.metrics === null ? null : JSON.stringify(parsed.metrics);
    }
    if (parsed.startedAt !== undefined) {
      updates.startedAt = parsed.startedAt;
    }
    if (parsed.finishedAt !== undefined) {
      updates.finishedAt = parsed.finishedAt;
    }
    if (Object.keys(updates).length === 0) {
      return this.getById(id);
    }
    const updated = firstRow(
      this.db.update(runs).set(updates).where(eq(runs.id, id)).returning().all(),
    );
    return Promise.resolve(updated === undefined ? null : mapRunRow(updated));
  }

  public async addStep(input: CreateRunStepInput): Promise<RunStep | null> {
    const parsed = parseInput(createRunStepInputSchema, input, "CreateRunStepInput");
    const row = this.db.transaction((tx) => {
      const run = firstRow(
        tx.select({ id: runs.id }).from(runs).where(eq(runs.id, parsed.runId)).all(),
      );
      if (run === undefined) {
        return undefined;
      }
      const last = firstRow(
        tx
          .select({ idx: runSteps.idx })
          .from(runSteps)
          .where(eq(runSteps.runId, parsed.runId))
          .orderBy(desc(runSteps.idx))
          .limit(1)
          .all(),
      );
      const record: RunStepRow = {
        id: randomUUID(),
        runId: parsed.runId,
        idx: last === undefined ? 0 : last.idx + 1,
        type: parsed.type,
        payload: JSON.stringify(parsed.payload),
        durationMs: parsed.durationMs,
        createdAt: Date.now(),
      };
      return firstRow(tx.insert(runSteps).values(record).returning().all());
    });
    return Promise.resolve(row === undefined ? null : mapStepRow(row));
  }

  public async listSteps(runId: string): Promise<RunStep[]> {
    const rows = this.db
      .select()
      .from(runSteps)
      .where(eq(runSteps.runId, runId))
      .orderBy(asc(runSteps.idx))
      .all();
    return Promise.resolve(rows.map(mapStepRow));
  }

  public async failInterrupted(reason: string): Promise<number> {
    const changed = this.db
      .update(runs)
      .set({ status: "failed", error: reason, finishedAt: Date.now() })
      .where(inArray(runs.status, UNFINISHED))
      .returning({ id: runs.id })
      .all();
    return Promise.resolve(changed.length);
  }

  public async delete(id: string): Promise<boolean> {
    const deleted = firstRow(
      this.db.delete(runs).where(eq(runs.id, id)).returning({ id: runs.id }).all(),
    );
    return Promise.resolve(deleted !== undefined);
  }
}
