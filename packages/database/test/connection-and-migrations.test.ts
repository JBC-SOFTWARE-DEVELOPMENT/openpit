/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import {
  openVenueDatabase,
  backupDatabase,
  runMigrations,
  migrations,
  VenueRepository,
  DriverRepository,
} from "../src/index.js";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "openpit-db-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("openVenueDatabase, pragmas, migrations, and backup", () => {
  it("enables WAL journal mode, foreign keys, and busy_timeout on file DBs", () => {
    const dir = createTempDir();
    const dbPath = join(dir, "venue.db");
    const db = openVenueDatabase(dbPath);
    try {
      const journal = db.prepare("PRAGMA journal_mode").get() as { journal_mode: string };
      const fk = db.prepare("PRAGMA foreign_keys").get() as { foreign_keys: number };
      const busy = db.prepare("PRAGMA busy_timeout").get() as { timeout: number };
      const recursive = db.prepare("PRAGMA recursive_triggers").get() as {
        recursive_triggers: number;
      };

      expect(journal.journal_mode.toLowerCase()).toBe("wal");
      expect(fk.foreign_keys).toBe(1);
      expect(busy.timeout).toBe(5000);
      expect(recursive.recursive_triggers).toBe(1);
    } finally {
      db.close();
    }
  });

  it("enforces foreign key constraints on invalid references", () => {
    const db = openVenueDatabase(":memory:");
    try {
      expect(() =>
        db
          .prepare(
            "INSERT INTO admin_sessions (token_hash, admin_user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
          )
          .run("hash-1", "non-existent-admin", "2027-01-01T00:00:00Z", "2026-12-30T00:00:00Z"),
      ).toThrow();
    } finally {
      db.close();
    }
  });

  it("runs migrations idempotently and tracks applied versions in schema_migrations", () => {
    const db = openVenueDatabase(":memory:");
    try {
      const firstRun = runMigrations(db, migrations);
      expect(firstRun).toEqual([]);

      const rows = db
        .prepare("SELECT version, name, applied_at FROM schema_migrations ORDER BY version")
        .all() as Array<{ version: number; name: string; applied_at: string }>;

      expect(rows.length).toBe(1);
      expect(rows[0].version).toBe(1);
      expect(rows[0].name).toBe("001_initial_venue");
      expect(rows[0].applied_at).toBeTruthy();

      const expectedTables = [
        "schema_migrations",
        "venue_settings",
        "admin_users",
        "admin_sessions",
        "device_pairings",
        "api_keys",
        "rigs",
        "launch_presets",
        "organizations",
        "drivers",
        "signup_forms",
        "waiver_submissions",
        "sessions",
        "session_rigs",
        "laps",
        "traffic_runs",
        "open_track_events",
        "open_track_guests",
        "challenges",
        "leagues",
        "league_entries",
        "league_rounds",
        "league_results",
        "leaderboards",
        "webhooks",
        "discord_integrations",
        "federation_peers",
        "federation_outbox",
        "hub_global_cache",
        "ai_action_approvals",
        "ai_audit_logs",
      ];

      const existing = (
        db
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
          .all() as Array<{ name: string }>
      ).map((r) => r.name);

      for (const table of expectedTables) {
        expect(existing).toContain(table);
      }

      const venueRepo = new VenueRepository(db);
      const settings = venueRepo.getSettings();
      expect(settings.id).toBe(1);
      expect(settings.mcpApprovalMode).toBe("out_of_band");
      expect(settings.rigLauncherPolicy).toBe("locked_to_staff");
    } finally {
      db.close();
    }
  });

  it("creates a consistent SQLite backup with VACUUM INTO and restores cleanly", () => {
    const dir = createTempDir();
    const dbPath = join(dir, "live.db");
    const backupPath = join(dir, "backups", "live-backup.db");

    const db = openVenueDatabase(dbPath);
    try {
      const venueRepo = new VenueRepository(db);
      venueRepo.updateSettings({ name: "Apex Miami", slug: "apex-miami" });

      const driverRepo = new DriverRepository(db);
      driverRepo.createDriver({
        displayName: "Carlos Sainz",
        handle: "csainz",
        email: "carlos@example.com",
        isEventGuest: true,
      });

      backupDatabase(db, backupPath);
      expect(existsSync(backupPath)).toBe(true);
    } finally {
      db.close();
    }

    const restored = new DatabaseSync(backupPath);
    try {
      const integrity = restored.prepare("PRAGMA integrity_check").get() as {
        integrity_check: string;
      };
      expect(integrity.integrity_check).toBe("ok");

      const venueRepo = new VenueRepository(restored);
      expect(venueRepo.getSettings().name).toBe("Apex Miami");

      const driverRepo = new DriverRepository(restored);
      const driver = driverRepo.getDriverByHandle("csainz");
      expect(driver).not.toBeNull();
      expect(driver?.isEventGuest).toBe(true);
      expect(driver?.email).toBe("carlos@example.com");
    } finally {
      restored.close();
    }
  });

  it("rejects empty, null-byte, :memory:, and file: backup paths safely", () => {
    const db = openVenueDatabase(":memory:");
    try {
      expect(() => backupDatabase(db, "")).toThrow();
      expect(() => backupDatabase(db, "bad\0path.db")).toThrow();
      expect(() => backupDatabase(db, ":memory:")).toThrow();
      expect(() => backupDatabase(db, "file:backup.db")).toThrow();
    } finally {
      db.close();
    }
  });

  it("supports boolean 0/1 round-trips across sqlite rows", () => {
    const db = openVenueDatabase(":memory:");
    try {
      const driverRepo = new DriverRepository(db);
      const guest = driverRepo.createDriver({
        displayName: "Walk In",
        handle: "walkin1",
        isEventGuest: true,
      });
      const rawGuest = db
        .prepare("SELECT is_event_guest FROM drivers WHERE id = ?")
        .get(guest.id) as { is_event_guest: number };
      expect(rawGuest.is_event_guest).toBe(1);
      expect(driverRepo.getDriverById(guest.id)?.isEventGuest).toBe(true);

      const member = driverRepo.updateDriver(guest.id, { isEventGuest: false });
      const rawMember = db
        .prepare("SELECT is_event_guest FROM drivers WHERE id = ?")
        .get(guest.id) as { is_event_guest: number };
      expect(rawMember.is_event_guest).toBe(0);
      expect(member?.isEventGuest).toBe(false);
    } finally {
      db.close();
    }
  });
});
