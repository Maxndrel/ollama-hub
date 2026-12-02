import { ValidationError } from "@hub/core";
import type { z } from "zod";

export function parseInput<T>(
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  input: unknown,
  context: string,
): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    const details = result.error.issues.map((issue) => issue.message).join("; ");
    throw new ValidationError(`Invalid ${context}: ${details}`);
  }
  return result.data;
}

export function parseJsonColumn<T>(raw: string, schema: z.ZodType<T>, column: string): T {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new ValidationError(`Invalid JSON in ${column}`, { cause: error });
  }
  return parseInput(schema, parsed, column);
}

export function parseRow<T>(schema: z.ZodType<T>, row: unknown, entity: string): T {
  return parseInput(schema, row, `${entity} row`);
}

/**
 * Drizzle types `.returning().get()` on insert/update as always returning a row,
 * but SQLite yields no row when nothing matches. Read rows as an array instead.
 */
export function firstRow<T>(rows: readonly T[]): T | undefined {
  return rows.length > 0 ? rows[0] : undefined;
}
