/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { DatabaseSync } from "node:sqlite";
import { nowIso, withTransaction } from "./helpers.js";
import {
  MIGRATION_001_NAME,
  MIGRATION_001_SQL,
  MIGRATION_001_VERSION,
} from "./migrations/001_initial_venue.js";

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export const migrations: readonly Migration[] = [
  {
    version: MIGRATION_001_VERSION,
    name: MIGRATION_001_NAME,
    sql: MIGRATION_001_SQL,
  },
];

const SCHEMA_MIGRATIONS_DDL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TEXT NOT NULL
);
`;

export function runMigrations(
  db: DatabaseSync,
  migrationList: readonly Migration[] = migrations,
): number[] {
  db.exec(SCHEMA_MIGRATIONS_DDL);

  const appliedRows = db
    .prepare("SELECT version FROM schema_migrations ORDER BY version ASC")
    .all() as Array<{ version: number }>;
  const applied = new Set(appliedRows.map((row) => row.version));

  const sorted = [...migrationList].sort((a, b) => a.version - b.version);
  const newlyApplied: number[] = [];

  for (const migration of sorted) {
    if (applied.has(migration.version)) {
      continue;
    }
    withTransaction(db, () => {
      db.exec(migration.sql);
      db.prepare(
        "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
      ).run(migration.version, migration.name, nowIso());
    });
    newlyApplied.push(migration.version);
  }

  return newlyApplied;
}
