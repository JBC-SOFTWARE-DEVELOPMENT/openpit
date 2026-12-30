/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { CANONICAL_CARS, CANONICAL_TRACKS } from "@openpit/sim-adapters";

export interface HubSettingsRow {
  id: number;
  name: string;
  registration_mode: "approval_required" | "open";
  updated_at: string;
}

export interface HubAdminRow {
  id: string;
  username: string;
  password_hash: string;
  created_at: string;
}

export interface HubVenueRow {
  id: string;
  slug: string;
  name: string;
  city: string | null;
  country: string | null;
  color: string | null;
  website_url: string | null;
  shared_secret: string;
  status: "pending" | "approved" | "revoked";
  verified_badge: number;
  visible: number;
  created_at: string;
  approved_at: string | null;
}

export interface PassportRow {
  id: string;
  handle: string;
  display_name: string;
  claim_code_hash: string;
  home_venue_slug: string | null;
  created_at: string;
}

export interface PassportVenueLinkRow {
  passport_id: string;
  venue_slug: string;
  linked_at: string;
}

export interface GlobalLapTombstoneRow {
  venue_slug: string;
  lap_id: string;
  version: number;
  event_id: string;
  reason: string;
  retracted_at: string;
}

export interface GlobalLapRow {
  id: string;
  venue_slug: string;
  lap_id: string;
  version: number;
  event_id: string;
  driver_public_id: string;
  passport_id: string | null;
  driver_handle: string;
  sim: string;
  track_slug: string;
  car_slug: string;
  car_class: string | null;
  lap_time_ms: number;
  sector_times_json: string;
  is_valid: number;
  retracted: number;
  retract_reason: string | null;
  verified_content: number;
  fixed_setup: number;
  assists_used_json: string;
  recorded_at: string;
  received_at: string;
}

export interface InterVenueCompetitionRow {
  id: string;
  title: string;
  invite_code: string;
  host_venue_slug: string;
  kind: "shared_board" | "points_series";
  sim: string;
  rules_json: string;
  points_json: string;
  status: "open" | "closed";
  created_at: string;
}

export interface InterVenueParticipantRow {
  competition_id: string;
  venue_slug: string;
  venue_color: string | null;
  joined_at: string;
}

export interface InterVenueRoundRow {
  id: string;
  competition_id: string;
  round_number: number;
  name: string;
  track_slug: string;
  car_slug: string | null;
  car_class: string | null;
  fixed_setup_only: number;
  starts_at: string | null;
  ends_at: string | null;
  status: "active" | "finalized";
  finalized_at: string | null;
}

export interface InterVenueFrozenResultRow {
  id: string;
  round_id: string;
  competition_id: string;
  venue_slug: string;
  driver_key: string;
  driver_handle: string;
  passport_id: string | null;
  best_lap_ms: number;
  position: number;
  points_awarded: number;
  frozen_at: string;
}

export function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // Ignore rollback errors if the transaction is already closed.
    }
    throw err;
  }
}

export function openHubDatabase(dbPath: string, nowIso = new Date().toISOString()): DatabaseSync {
  if (dbPath !== ":memory:") {
    mkdirSync(dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");

  // Hard ZERO-PII schema: no email, phone, waiver, tags, consent, signature, or address columns.
  db.exec(`
    CREATE TABLE IF NOT EXISTS hub_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      name TEXT NOT NULL,
      registration_mode TEXT NOT NULL CHECK (registration_mode IN ('approval_required', 'open')),
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hub_admins (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hub_sessions (
      token_hash TEXT PRIMARY KEY,
      admin_id TEXT NOT NULL REFERENCES hub_admins(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS venues (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      city TEXT,
      country TEXT,
      color TEXT,
      website_url TEXT,
      shared_secret TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'revoked')),
      verified_badge INTEGER NOT NULL DEFAULT 0,
      visible INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      approved_at TEXT
    );

    CREATE TABLE IF NOT EXISTS canonical_content (
      kind TEXT NOT NULL CHECK (kind IN ('track', 'car')),
      sim TEXT NOT NULL,
      slug TEXT NOT NULL,
      display_name TEXT NOT NULL,
      official INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY (kind, sim, slug)
    );

    CREATE TABLE IF NOT EXISTS passports (
      id TEXT PRIMARY KEY,
      handle TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      claim_code_hash TEXT NOT NULL,
      home_venue_slug TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS passport_venue_links (
      passport_id TEXT NOT NULL REFERENCES passports(id) ON DELETE CASCADE,
      venue_slug TEXT NOT NULL,
      linked_at TEXT NOT NULL,
      PRIMARY KEY (passport_id, venue_slug)
    );

    CREATE TABLE IF NOT EXISTS global_laps (
      id TEXT PRIMARY KEY,
      venue_slug TEXT NOT NULL REFERENCES venues(slug) ON DELETE CASCADE,
      lap_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      event_id TEXT NOT NULL,
      driver_public_id TEXT NOT NULL,
      passport_id TEXT,
      driver_handle TEXT NOT NULL,
      sim TEXT NOT NULL,
      track_slug TEXT NOT NULL,
      car_slug TEXT NOT NULL,
      car_class TEXT,
      lap_time_ms INTEGER NOT NULL,
      sector_times_json TEXT NOT NULL,
      is_valid INTEGER NOT NULL DEFAULT 1,
      retracted INTEGER NOT NULL DEFAULT 0,
      retract_reason TEXT,
      verified_content INTEGER NOT NULL DEFAULT 0,
      fixed_setup INTEGER NOT NULL DEFAULT 0,
      assists_used_json TEXT NOT NULL,
      recorded_at TEXT NOT NULL,
      received_at TEXT NOT NULL,
      UNIQUE (venue_slug, lap_id)
    );

    CREATE TABLE IF NOT EXISTS global_lap_tombstones (
      venue_slug TEXT NOT NULL REFERENCES venues(slug) ON DELETE CASCADE,
      lap_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      event_id TEXT NOT NULL,
      reason TEXT NOT NULL,
      retracted_at TEXT NOT NULL,
      PRIMARY KEY (venue_slug, lap_id)
    );

    CREATE INDEX IF NOT EXISTS idx_global_laps_combo
      ON global_laps (sim, track_slug, car_slug, is_valid, retracted, lap_time_ms);
    CREATE INDEX IF NOT EXISTS idx_global_laps_passport
      ON global_laps (passport_id) WHERE passport_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_global_laps_venue
      ON global_laps (venue_slug, is_valid, retracted);

    CREATE TABLE IF NOT EXISTS inter_venue_competitions (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      invite_code TEXT NOT NULL UNIQUE,
      host_venue_slug TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('shared_board', 'points_series')),
      sim TEXT NOT NULL,
      rules_json TEXT NOT NULL,
      points_json TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('open', 'closed')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS inter_venue_participants (
      competition_id TEXT NOT NULL REFERENCES inter_venue_competitions(id) ON DELETE CASCADE,
      venue_slug TEXT NOT NULL,
      venue_color TEXT,
      joined_at TEXT NOT NULL,
      PRIMARY KEY (competition_id, venue_slug)
    );

    CREATE TABLE IF NOT EXISTS inter_venue_rounds (
      id TEXT PRIMARY KEY,
      competition_id TEXT NOT NULL REFERENCES inter_venue_competitions(id) ON DELETE CASCADE,
      round_number INTEGER NOT NULL,
      name TEXT NOT NULL,
      track_slug TEXT NOT NULL,
      car_slug TEXT,
      car_class TEXT,
      fixed_setup_only INTEGER NOT NULL DEFAULT 0,
      starts_at TEXT,
      ends_at TEXT,
      status TEXT NOT NULL CHECK (status IN ('active', 'finalized')),
      finalized_at TEXT,
      UNIQUE (competition_id, round_number)
    );

    CREATE TABLE IF NOT EXISTS inter_venue_frozen_results (
      id TEXT PRIMARY KEY,
      round_id TEXT NOT NULL REFERENCES inter_venue_rounds(id) ON DELETE CASCADE,
      competition_id TEXT NOT NULL REFERENCES inter_venue_competitions(id) ON DELETE CASCADE,
      venue_slug TEXT NOT NULL,
      driver_key TEXT NOT NULL,
      driver_handle TEXT NOT NULL,
      passport_id TEXT,
      best_lap_ms INTEGER NOT NULL,
      position INTEGER NOT NULL,
      points_awarded INTEGER NOT NULL,
      frozen_at TEXT NOT NULL,
      UNIQUE (round_id, driver_key)
    );

    CREATE INDEX IF NOT EXISTS idx_frozen_results_comp
      ON inter_venue_frozen_results (competition_id, round_id, position);
  `);

  withTransaction(db, () => {
    db.prepare(
      `INSERT OR IGNORE INTO hub_settings (id, name, registration_mode, updated_at)
       VALUES (1, 'OpenLaps Global Hub', 'approval_required', ?)`,
    ).run(nowIso);

    const upsertContent = db.prepare(
      `INSERT OR IGNORE INTO canonical_content (kind, sim, slug, display_name, official)
       VALUES (?, ?, ?, ?, ?)`,
    );
    for (const track of CANONICAL_TRACKS) {
      upsertContent.run("track", track.sim, track.slug, track.name, track.official ? 1 : 0);
    }
    for (const car of CANONICAL_CARS) {
      upsertContent.run("car", car.sim, car.slug, car.name, car.official ? 1 : 0);
    }
  });

  return db;
}

export function getHubSettings(db: DatabaseSync): HubSettingsRow {
  return db
    .prepare("SELECT id, name, registration_mode, updated_at FROM hub_settings WHERE id = 1")
    .get() as unknown as HubSettingsRow;
}

export function isOfficialCombo(
  db: DatabaseSync,
  sim: string,
  trackSlug: string,
  carSlug: string,
): boolean {
  const track = db
    .prepare(
      "SELECT official FROM canonical_content WHERE kind = 'track' AND sim = ? AND slug = ?",
    )
    .get(sim, trackSlug) as { official: number } | undefined;
  const car = db
    .prepare("SELECT official FROM canonical_content WHERE kind = 'car' AND sim = ? AND slug = ?")
    .get(sim, carSlug) as { official: number } | undefined;
  return track?.official === 1 && car?.official === 1;
}
