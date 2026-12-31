/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import {
  HubLapRetractionSchema,
  HubLapSubmissionSchema,
  toPublicDriver,
  type HubLapRetraction,
  type HubLapSubmission,
  type SimId,
} from "@openpit/protocol";
import { serializeCsv } from "../csv.js";
import {
  asRow,
  asRows,
  boolToInt,
  intToBool,
  newId,
  nowIso,
  parseJson,
  withTransaction,
  type SqlRow,
} from "../helpers.js";

export interface LapRecord {
  id: string;
  sessionId: string;
  rigId: string;
  driverId: string | null;
  sim: SimId;
  trackSlug: string;
  carSlug: string;
  carClass: string | null;
  lapNumber: number;
  lapTimeMs: number;
  sectorTimesMs: number[];
  isValid: boolean;
  invalidReason: string | null;
  verifiedContent: boolean;
  fixedSetup: boolean;
  assistsUsed: string[];
  isEventGuest: boolean;
  version: number;
  recordedAt: string;
  updatedAt: string;
}

export interface CreateLapInput {
  id?: string;
  sessionId: string;
  rigId: string;
  driverId?: string | null;
  sim: SimId;
  trackSlug: string;
  carSlug: string;
  carClass?: string | null;
  lapNumber: number;
  lapTimeMs: number;
  sectorTimesMs?: number[];
  isValid?: boolean;
  invalidReason?: string | null;
  verifiedContent?: boolean;
  fixedSetup?: boolean;
  assistsUsed?: string[];
  isEventGuest?: boolean;
  recordedAt?: string;
  updatedAt?: string;
}

export interface UpdateLapInput {
  driverId?: string | null;
  trackSlug?: string;
  carSlug?: string;
  carClass?: string | null;
  lapTimeMs?: number;
  sectorTimesMs?: number[];
  isValid?: boolean;
  invalidReason?: string | null;
  verifiedContent?: boolean;
  fixedSetup?: boolean;
  assistsUsed?: string[];
  isEventGuest?: boolean;
}

export interface LapFilter {
  sessionId?: string;
  rigId?: string;
  driverId?: string;
  sim?: SimId;
  trackSlug?: string;
  carSlug?: string;
  carClass?: string;
  isValid?: boolean;
  from?: string;
  to?: string;
  limit?: number;
}

function mapLap(row: SqlRow): LapRecord {
  return {
    id: String(row.id),
    sessionId: String(row.session_id),
    rigId: String(row.rig_id),
    driverId: (row.driver_id as string | null) ?? null,
    sim: row.sim as SimId,
    trackSlug: String(row.track_slug),
    carSlug: String(row.car_slug),
    carClass: (row.car_class as string | null) ?? null,
    lapNumber: Number(row.lap_number),
    lapTimeMs: Number(row.lap_time_ms),
    sectorTimesMs: parseJson<number[]>(row.sector_times_json as string | null, []),
    isValid: intToBool(row.is_valid),
    invalidReason: (row.invalid_reason as string | null) ?? null,
    verifiedContent: intToBool(row.verified_content),
    fixedSetup: intToBool(row.fixed_setup),
    assistsUsed: parseJson<string[]>(row.assists_used as string | null, []),
    isEventGuest: intToBool(row.is_event_guest),
    version: Number(row.version),
    recordedAt: String(row.recorded_at),
    updatedAt: String(row.updated_at),
  };
}

function buildLapWhere(filter?: LapFilter): { where: string; params: SQLInputValue[] } {
  const clauses: string[] = [];
  const params: SQLInputValue[] = [];
  if (filter?.sessionId) {
    clauses.push("l.session_id = ?");
    params.push(filter.sessionId);
  }
  if (filter?.rigId) {
    clauses.push("l.rig_id = ?");
    params.push(filter.rigId);
  }
  if (filter?.driverId) {
    clauses.push("l.driver_id = ?");
    params.push(filter.driverId);
  }
  if (filter?.sim) {
    clauses.push("l.sim = ?");
    params.push(filter.sim);
  }
  if (filter?.trackSlug) {
    clauses.push("l.track_slug = ?");
    params.push(filter.trackSlug);
  }
  if (filter?.carSlug) {
    clauses.push("l.car_slug = ?");
    params.push(filter.carSlug);
  }
  if (filter?.carClass) {
    clauses.push("l.car_class = ?");
    params.push(filter.carClass);
  }
  if (filter?.isValid !== undefined) {
    clauses.push("l.is_valid = ?");
    params.push(boolToInt(filter.isValid));
  }
  if (filter?.from) {
    clauses.push("l.recorded_at >= ?");
    params.push(filter.from);
  }
  if (filter?.to) {
    clauses.push("l.recorded_at <= ?");
    params.push(filter.to);
  }
  return {
    where: clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "",
    params,
  };
}

export class LapRepository {
  constructor(private readonly db: DatabaseSync) {}

  createLap(input: CreateLapInput): LapRecord {
    const id = input.id ?? newId();
    const recordedAt = input.recordedAt ?? nowIso();
    const updatedAt = input.updatedAt ?? recordedAt;

    this.db
      .prepare(
        `INSERT INTO laps (
          id, session_id, rig_id, driver_id, sim, track_slug, car_slug, car_class,
          lap_number, lap_time_ms, sector_times_json, is_valid, invalid_reason,
          verified_content, fixed_setup, assists_used, is_event_guest, version,
          recorded_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      )
      .run(
        id,
        input.sessionId,
        input.rigId,
        input.driverId ?? null,
        input.sim,
        input.trackSlug,
        input.carSlug,
        input.carClass ?? null,
        input.lapNumber,
        input.lapTimeMs,
        JSON.stringify(input.sectorTimesMs ?? []),
        boolToInt(input.isValid ?? true),
        input.invalidReason ?? null,
        boolToInt(input.verifiedContent ?? false),
        boolToInt(input.fixedSetup ?? false),
        JSON.stringify(input.assistsUsed ?? []),
        boolToInt(input.isEventGuest ?? false),
        recordedAt,
        updatedAt,
      );
    return this.getLapById(id)!;
  }

  getLapById(id: string): LapRecord | null {
    const row = asRow(this.db.prepare("SELECT * FROM laps WHERE id = ?").get(id));
    return row ? mapLap(row) : null;
  }

  listLaps(filter?: LapFilter): LapRecord[] {
    const { where, params } = buildLapWhere(filter);
    const limitSql = filter?.limit !== undefined ? "LIMIT ?" : "";
    if (filter?.limit !== undefined) {
      params.push(filter.limit);
    }
    return asRows(
      this.db
        .prepare(`SELECT l.* FROM laps l ${where} ORDER BY l.recorded_at DESC ${limitSql}`)
        .all(...params),
    ).map(mapLap);
  }

  updateLap(id: string, patch: UpdateLapInput): LapRecord | null {
    const current = this.getLapById(id);
    if (!current) return null;

    this.db
      .prepare(
        `UPDATE laps SET
          driver_id = ?,
          track_slug = ?,
          car_slug = ?,
          car_class = ?,
          lap_time_ms = ?,
          sector_times_json = ?,
          is_valid = ?,
          invalid_reason = ?,
          verified_content = ?,
          fixed_setup = ?,
          assists_used = ?,
          is_event_guest = ?,
          version = version + 1,
          updated_at = ?
        WHERE id = ?`,
      )
      .run(
        patch.driverId !== undefined ? patch.driverId : current.driverId,
        patch.trackSlug ?? current.trackSlug,
        patch.carSlug ?? current.carSlug,
        patch.carClass !== undefined ? patch.carClass : current.carClass,
        patch.lapTimeMs ?? current.lapTimeMs,
        JSON.stringify(patch.sectorTimesMs ?? current.sectorTimesMs),
        boolToInt(patch.isValid ?? current.isValid),
        patch.invalidReason !== undefined ? patch.invalidReason : current.invalidReason,
        boolToInt(patch.verifiedContent ?? current.verifiedContent),
        boolToInt(patch.fixedSetup ?? current.fixedSetup),
        JSON.stringify(patch.assistsUsed ?? current.assistsUsed),
        boolToInt(patch.isEventGuest ?? current.isEventGuest),
        nowIso(),
        id,
      );
    return this.getLapById(id);
  }

  invalidateLap(id: string, reason: string): LapRecord | null {
    return this.updateLap(id, { isValid: false, invalidReason: reason });
  }

  restoreLap(id: string): LapRecord | null {
    return this.updateLap(id, { isValid: true, invalidReason: null });
  }

  reassignDriver(id: string, driverId: string | null): LapRecord | null {
    return this.updateLap(id, { driverId });
  }

  fixCarOrTrack(
    id: string,
    fix: { trackSlug?: string; carSlug?: string; carClass?: string | null },
  ): LapRecord | null {
    return this.updateLap(id, fix);
  }

  bulkUpdateLaps(ids: string[], patch: UpdateLapInput): LapRecord[] {
    if (ids.length === 0) return [];
    return withTransaction(this.db, () => {
      const updated: LapRecord[] = [];
      for (const id of ids) {
        const row = this.updateLap(id, patch);
        if (row) updated.push(row);
      }
      return updated;
    });
  }

  deleteLap(id: string): boolean {
    return this.db.prepare("DELETE FROM laps WHERE id = ?").run(id).changes > 0;
  }

  exportLapsCsv(filter?: LapFilter): string {
    const { where, params } = buildLapWhere(filter);
    const limitSql = filter?.limit !== undefined ? "LIMIT ?" : "";
    if (filter?.limit !== undefined) {
      params.push(filter.limit);
    }

    const rows = asRows(
      this.db
        .prepare(
          `SELECT
            l.id,
            l.session_id,
            l.rig_id,
            d.public_id AS driver_public_id,
            d.display_name AS driver_display_name,
            d.handle AS driver_handle,
            l.sim,
            l.track_slug,
            l.car_slug,
            l.car_class,
            l.lap_number,
            l.lap_time_ms,
            l.sector_times_json,
            l.is_valid,
            l.invalid_reason,
            l.verified_content,
            l.fixed_setup,
            l.assists_used,
            l.is_event_guest,
            l.version,
            l.recorded_at,
            l.updated_at
           FROM laps l
           LEFT JOIN drivers d ON d.id = l.driver_id
           ${where}
           ORDER BY l.recorded_at DESC ${limitSql}`,
        )
        .all(...params),
    );

    return serializeCsv(
      [
        "id",
        "session_id",
        "rig_id",
        "driver_public_id",
        "driver_display_name",
        "driver_handle",
        "sim",
        "track_slug",
        "car_slug",
        "car_class",
        "lap_number",
        "lap_time_ms",
        "sector_times_json",
        "is_valid",
        "invalid_reason",
        "verified_content",
        "fixed_setup",
        "assists_used",
        "is_event_guest",
        "version",
        "recorded_at",
        "updated_at",
      ],
      rows.map((r) => [
        r.id as string,
        r.session_id as string,
        r.rig_id as string,
        (r.driver_public_id as string | null) ?? null,
        (r.driver_display_name as string | null) ?? null,
        (r.driver_handle as string | null) ?? null,
        r.sim as string,
        r.track_slug as string,
        r.car_slug as string,
        (r.car_class as string | null) ?? null,
        Number(r.lap_number),
        Number(r.lap_time_ms),
        r.sector_times_json as string,
        intToBool(r.is_valid),
        (r.invalid_reason as string | null) ?? null,
        intToBool(r.verified_content),
        intToBool(r.fixed_setup),
        r.assists_used as string,
        intToBool(r.is_event_guest),
        Number(r.version),
        r.recorded_at as string,
        r.updated_at as string,
      ]),
    );
  }

  toHubLapSubmission(lapId: string, venueSlug: string, eventId = newId()): HubLapSubmission | null {
    const row = asRow(
      this.db
        .prepare(
          `SELECT
            l.*,
            d.public_id AS driver_public_id,
            d.display_name AS driver_display_name,
            d.handle AS driver_handle,
            d.passport_id AS driver_passport_id,
            o.name AS organization_name
           FROM laps l
           LEFT JOIN drivers d ON d.id = l.driver_id
           LEFT JOIN organizations o ON o.id = d.organization_id
           WHERE l.id = ?`,
        )
        .get(lapId),
    );
    if (!row || !row.driver_public_id || !row.driver_handle || !row.driver_display_name) {
      return null;
    }

    const pub = toPublicDriver({
      publicId: String(row.driver_public_id),
      displayName: String(row.driver_display_name),
      handle: String(row.driver_handle),
      passportId: (row.driver_passport_id as string | null) ?? null,
      organizationName: (row.organization_name as string | null) ?? null,
    });

    return HubLapSubmissionSchema.parse({
      eventId,
      version: Number(row.version),
      venueSlug,
      lapId: String(row.id),
      driverPublicId: pub.publicId,
      passportId: pub.passportId ?? null,
      driverHandle: pub.handle,
      sim: row.sim as SimId,
      trackSlug: String(row.track_slug),
      carSlug: String(row.car_slug),
      carClass: (row.car_class as string | null) ?? null,
      lapTimeMs: Number(row.lap_time_ms),
      sectorTimesMs: parseJson<number[]>(row.sector_times_json as string | null, []),
      isValid: intToBool(row.is_valid),
      verifiedContent: intToBool(row.verified_content),
      fixedSetup: intToBool(row.fixed_setup),
      assistsUsed: parseJson<string[]>(row.assists_used as string | null, []),
      recordedAt: String(row.recorded_at),
    });
  }

  toHubLapRetraction(
    lapId: string,
    venueSlug: string,
    reason: string,
    eventId = newId(),
    retractedAt = nowIso(),
  ): HubLapRetraction | null {
    const lap = this.getLapById(lapId);
    if (!lap) return null;

    return HubLapRetractionSchema.parse({
      eventId,
      version: lap.version,
      venueSlug,
      lapId: lap.id,
      reason,
      retractedAt,
    });
  }
}
