/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

const txDepth = new WeakMap<DatabaseSync, number>();

export function boolToInt(value: boolean): 0 | 1 {
  return value ? 1 : 0;
}

export function intToBool(value: unknown): boolean {
  return Number(value) === 1;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function newId(): string {
  return randomUUID();
}

export function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (raw === null || raw === undefined || raw === "") {
    return fallback;
  }
  return JSON.parse(raw) as T;
}

export function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
  const depth = txDepth.get(db) ?? 0;
  const savepoint = `openpit_sp_${depth}`;

  if (depth === 0) {
    db.exec("BEGIN IMMEDIATE");
  } else {
    db.exec(`SAVEPOINT ${savepoint}`);
  }
  txDepth.set(db, depth + 1);

  try {
    const result = fn();
    if (depth === 0) {
      db.exec("COMMIT");
    } else {
      db.exec(`RELEASE SAVEPOINT ${savepoint}`);
    }
    return result;
  } catch (err) {
    try {
      if (depth === 0) {
        db.exec("ROLLBACK");
      } else {
        db.exec(`ROLLBACK TO SAVEPOINT ${savepoint}`);
        db.exec(`RELEASE SAVEPOINT ${savepoint}`);
      }
    } catch {
      // Preserve the original failure if SQLite already rolled back.
    }
    throw err;
  } finally {
    if (depth === 0) {
      txDepth.delete(db);
    } else {
      txDepth.set(db, depth);
    }
  }
}

export type SqlRow = Record<string, unknown>;

export function asRow(value: unknown): SqlRow | null {
  if (value === undefined || value === null) {
    return null;
  }
  return value as SqlRow;
}

export function asRows(values: unknown[]): SqlRow[] {
  return values as SqlRow[];
}
