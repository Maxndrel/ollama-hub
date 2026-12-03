import { asc, eq } from "drizzle-orm";
import { ValidationError, type ModelSettingsRepo } from "@hub/core";
import {
  modelSettingsSchema,
  updateModelSettingsInputSchema,
  type ModelSettings,
  type UpdateModelSettingsInput,
} from "@hub/shared";
import type { HubDatabase } from "../database.js";
import { modelSettings } from "../schema.js";
import { firstRow, parseInput, parseRow } from "./helpers.js";

function mapRow(row: typeof modelSettings.$inferSelect): ModelSettings {
  return parseRow(modelSettingsSchema, row, "ModelSettings");
}

export class SqliteModelSettingsRepo implements ModelSettingsRepo {
  private readonly db: HubDatabase;

  public constructor(db: HubDatabase) {
    this.db = db;
  }

  public async get(model: string): Promise<ModelSettings | null> {
    const row = firstRow(
      this.db.select().from(modelSettings).where(eq(modelSettings.model, model)).all(),
    );
    return Promise.resolve(row === undefined ? null : mapRow(row));
  }

  public async list(): Promise<ModelSettings[]> {
    const rows = this.db.select().from(modelSettings).orderBy(asc(modelSettings.model)).all();
    return Promise.resolve(rows.map(mapRow));
  }

  public async upsert(model: string, input: UpdateModelSettingsInput): Promise<ModelSettings> {
    if (model.trim().length === 0 || model.length > 200) {
      throw new ValidationError("Invalid model name");
    }
    const parsed = parseInput(updateModelSettingsInputSchema, input, "UpdateModelSettingsInput");
    const result = this.db.transaction((tx) => {
      const current = firstRow(
        tx.select().from(modelSettings).where(eq(modelSettings.model, model)).all(),
      );
      const values = {
        numCtx: parsed.numCtx === undefined ? (current?.numCtx ?? null) : parsed.numCtx,
        thinkDefault:
          parsed.thinkDefault === undefined ? (current?.thinkDefault ?? null) : parsed.thinkDefault,
        updatedAt: Date.now(),
      };
      return tx
        .insert(modelSettings)
        .values({ model, ...values })
        .onConflictDoUpdate({ target: modelSettings.model, set: values })
        .returning()
        .all();
    });
    const row = firstRow(result);
    if (row === undefined) {
      throw new Error("Model settings were not found after upsert");
    }
    return Promise.resolve(mapRow(row));
  }

  public async delete(model: string): Promise<boolean> {
    const deleted = firstRow(
      this.db
        .delete(modelSettings)
        .where(eq(modelSettings.model, model))
        .returning({ model: modelSettings.model })
        .all(),
    );
    return Promise.resolve(deleted !== undefined);
  }
}
