/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { runMigrations } from "./migrate.js";

function isFilePath(dbPath: string): boolean {
  return dbPath !== ":memory:" && !dbPath.startsWith("file:");
}

export function openVenueDatabase(dbPath: string): DatabaseSync {
  if (!dbPath || dbPath.includes("\0")) {
    throw new Error("Invalid database path");
  }
  if (isFilePath(dbPath)) {
    mkdirSync(dirname(resolve(dbPath)), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec("PRAGMA recursive_triggers = ON;");

  runMigrations(db);
  return db;
}

export function backupDatabase(db: DatabaseSync, destPath: string): void {
  const trimmed = destPath.trim();
  if (
    !trimmed ||
    destPath.includes("\0") ||
    trimmed === ":memory:" ||
    trimmed.toLowerCase().startsWith("file:")
  ) {
    throw new Error("Invalid backup destination path");
  }
  const resolved = resolve(destPath);
  mkdirSync(dirname(resolved), { recursive: true });
  db.prepare("VACUUM INTO ?").run(resolved);
}
