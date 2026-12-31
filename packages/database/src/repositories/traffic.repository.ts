/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { toPublicDriver, type SimId } from "@openpit/protocol";
import {
  asRow,
  asRows,
  boolToInt,
  intToBool,
  newId,
  nowIso,
  type SqlRow,
} from "../helpers.js";

export interface TrafficRunRecord {
  id: string;
  sessionId: string;
  rigId: string;
  driverId: string | null;
  sim: SimId;
  trackSlug: string;
  carSlug: string;
  score: number;
  maxCombo: number;
  nearMisses: number;
  topSpeedKmh: number;
  livesTotal: number;
  livesRemaining: number;
  isValid: boolean;
  isEventGuest: boolean;
  startedAt: string;
  endedAt: string | null;
}

export interface CreateTrafficRunInput {
  id?: string;
  sessionId: string;
  rigId: string;
  driverId?: string | null;
  sim: SimId;
  trackSlug: string;
  carSlug: string;
  score?: number;
  maxCombo?: number;
  nearMisses?: number;
  topSpeedKmh?: number;
  livesTotal?: number;
  livesRemaining?: number;
  isValid?: boolean;
  isEventGuest?: boolean;
  startedAt?: string;
  endedAt?: string | null;
}

export interface UpdateTrafficRunInput {
  score?: number;
  maxCombo?: number;
  nearMisses?: number;
  topSpeedKmh?: number;
  livesRemaining?: number;
  isValid?: boolean;
  endedAt?: string | null;
}

export interface TrafficRunFilter {
  sessionId?: string;
  rigId?: string;
  driverId?: string;
  sim?: SimId;
  trackSlug?: string;
  carSlug?: string;
  isValid?: boolean;
  limit?: number;
}

export interface TrafficLeaderboardRow {
  rank: number;
  runId: string;
  driverPublicId: string;
  displayName: string;
  handle: string;
  passportId: string | null;
  sim: SimId;
  trackSlug: string;
  carSlug: string;
  score: number;
  maxCombo: number;
  nearMisses: number;
  topSpeedKmh: number;
  startedAt: string;
}

function mapRun(row: SqlRow): TrafficRunRecord {
  return {
    id: String(row.id),
    sessionId: String(row.session_id),
    rigId: String(row.rig_id),
    driverId: (row.driver_id as string | null) ?? null,
    sim: row.sim as SimId,
    trackSlug: String(row.track_slug),
    carSlug: String(row.car_slug),
    score: Number(row.score),
    maxCombo: Number(row.max_combo),
    nearMisses: Number(row.near_misses),
    topSpeedKmh: Number(row.top_speed_kmh),
    livesTotal: Number(row.lives_total),
    livesRemaining: Number(row.lives_remaining),
    isValid: intToBool(row.is_valid),
    isEventGuest: intToBool(row.is_event_guest),
    startedAt: String(row.started_at),
    endedAt: (row.ended_at as string | null) ?? null,
  };
}

export class TrafficRepository {
  constructor(private readonly db: DatabaseSync) {}

  createRun(input: CreateTrafficRunInput): TrafficRunRecord {
    const id = input.id ?? newId();
    const startedAt = input.startedAt ?? nowIso();
    const livesTotal = input.livesTotal ?? 3;
    this.db
      .prepare(
        `INSERT INTO traffic_runs (
          id, session_id, rig_id, driver_id, sim, track_slug, car_slug,
          score, max_combo, near_misses, top_speed_kmh,
          lives_total, lives_remaining, is_valid, is_event_guest,
          started_at, ended_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.sessionId,
        input.rigId,
        input.driverId ?? null,
        input.sim,
        input.trackSlug,
        input.carSlug,
        input.score ?? 0,
        input.maxCombo ?? 0,
        input.nearMisses ?? 0,
        input.topSpeedKmh ?? 0,
        livesTotal,
        input.livesRemaining ?? livesTotal,
        boolToInt(input.isValid ?? true),
        boolToInt(input.isEventGuest ?? false),
        startedAt,
        input.endedAt ?? null,
      );
    return this.getRunById(id)!;
  }

  getRunById(id: string): TrafficRunRecord | null {
    const row = asRow(this.db.prepare("SELECT * FROM traffic_runs WHERE id = ?").get(id));
    return row ? mapRun(row) : null;
  }

  updateRun(id: string, patch: UpdateTrafficRunInput): TrafficRunRecord | null {
    const current = this.getRunById(id);
    if (!current) return null;

    this.db
      .prepare(
        `UPDATE traffic_runs SET
          score = ?,
          max_combo = ?,
          near_misses = ?,
          top_speed_kmh = ?,
          lives_remaining = ?,
          is_valid = ?,
          ended_at = ?
        WHERE id = ?`,
      )
      .run(
        patch.score ?? current.score,
        patch.maxCombo ?? current.maxCombo,
        patch.nearMisses ?? current.nearMisses,
        patch.topSpeedKmh ?? current.topSpeedKmh,
        patch.livesRemaining ?? current.livesRemaining,
        boolToInt(patch.isValid ?? current.isValid),
        patch.endedAt !== undefined ? patch.endedAt : current.endedAt,
        id,
      );
    return this.getRunById(id);
  }

  listRuns(filter?: TrafficRunFilter): TrafficRunRecord[] {
    const clauses: string[] = [];
    const params: SQLInputValue[] = [];
    if (filter?.sessionId) {
      clauses.push("session_id = ?");
      params.push(filter.sessionId);
    }
    if (filter?.rigId) {
      clauses.push("rig_id = ?");
      params.push(filter.rigId);
    }
    if (filter?.driverId) {
      clauses.push("driver_id = ?");
      params.push(filter.driverId);
    }
    if (filter?.sim) {
      clauses.push("sim = ?");
      params.push(filter.sim);
    }
    if (filter?.trackSlug) {
      clauses.push("track_slug = ?");
      params.push(filter.trackSlug);
    }
    if (filter?.carSlug) {
      clauses.push("car_slug = ?");
      params.push(filter.carSlug);
    }
    if (filter?.isValid !== undefined) {
      clauses.push("is_valid = ?");
      params.push(boolToInt(filter.isValid));
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const limitSql = filter?.limit !== undefined ? "LIMIT ?" : "";
    if (filter?.limit !== undefined) params.push(filter.limit);
    return asRows(
      this.db
        .prepare(`SELECT * FROM traffic_runs ${where} ORDER BY started_at DESC ${limitSql}`)
        .all(...params),
    ).map(mapRun);
  }

  getLayoutLeaderboard(filter: {
    sim: SimId;
    trackSlug: string;
    carSlug?: string;
    includeEventGuests?: boolean;
    limit?: number;
  }): TrafficLeaderboardRow[] {
    const max = filter.limit ?? 50;
    if (max <= 0) return [];

    const clauses = ["t.is_valid = 1", "t.sim = ?", "t.track_slug = ?"];
    const params: SQLInputValue[] = [filter.sim, filter.trackSlug];
    if (filter.carSlug) {
      clauses.push("t.car_slug = ?");
      params.push(filter.carSlug);
    }
    if (filter.includeEventGuests === false) {
      clauses.push("t.is_event_guest = 0");
    }

    const rows = asRows(
      this.db
        .prepare(
          `SELECT
            t.*,
            d.public_id AS driver_public_id,
            d.display_name AS driver_display_name,
            d.handle AS driver_handle,
            d.passport_id AS driver_passport_id,
            o.name AS organization_name
           FROM traffic_runs t
           LEFT JOIN drivers d ON d.id = t.driver_id
           LEFT JOIN organizations o ON o.id = d.organization_id
           WHERE ${clauses.join(" AND ")}
           ORDER BY t.score DESC, t.max_combo DESC, t.top_speed_kmh DESC, t.started_at ASC`,
        )
        .all(...params),
    );

    const bestByDriver = new Set<string>();
    const results: TrafficLeaderboardRow[] = [];

    for (const row of rows) {
      const driverKey = row.driver_id ? String(row.driver_id) : `run:${String(row.id)}`;
      if (bestByDriver.has(driverKey)) continue;
      bestByDriver.add(driverKey);

      const pub = row.driver_public_id
        ? toPublicDriver({
            publicId: String(row.driver_public_id),
            displayName: String(row.driver_display_name),
            handle: String(row.driver_handle),
            passportId: (row.driver_passport_id as string | null) ?? null,
            organizationName: (row.organization_name as string | null) ?? null,
          })
        : {
            publicId: `guest:${String(row.id)}`,
            displayName: "Guest",
            handle: "guest",
            passportId: null,
          };

      results.push({
        rank: results.length + 1,
        runId: String(row.id),
        driverPublicId: pub.publicId,
        displayName: pub.displayName,
        handle: pub.handle,
        passportId: pub.passportId ?? null,
        sim: row.sim as SimId,
        trackSlug: String(row.track_slug),
        carSlug: String(row.car_slug),
        score: Number(row.score),
        maxCombo: Number(row.max_combo),
        nearMisses: Number(row.near_misses),
        topSpeedKmh: Number(row.top_speed_kmh),
        startedAt: String(row.started_at),
      });

      if (results.length >= max) break;
    }

    return results;
  }
}
