/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type {
  SessionMode,
  SessionStatus,
  SessionType,
  SimId,
  TrafficConfig,
} from "@openpit/protocol";
import {
  asRow,
  asRows,
  boolToInt,
  intToBool,
  newId,
  nowIso,
  parseJson,
  type SqlRow,
} from "../helpers.js";

export interface SessionRecord {
  id: string;
  type: SessionType;
  mode: SessionMode;
  status: SessionStatus;
  title: string | null;
  zone: string;
  sim: SimId;
  trackSlug: string;
  carSlug: string;
  serverMode: string | null;
  serverConfig: Record<string, unknown> | null;
  joinUri: string | null;
  isPublicRemoteJoin: boolean;
  remoteSeats: number;
  durationMinutes: number;
  startClockWhenReady: boolean;
  trafficConfig: TrafficConfig | null;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
}

export interface CreateSessionInput {
  id?: string;
  type: SessionType;
  mode: SessionMode;
  status?: SessionStatus;
  title?: string | null;
  zone?: string;
  sim: SimId;
  trackSlug: string;
  carSlug: string;
  serverMode?: string | null;
  serverConfig?: Record<string, unknown> | null;
  joinUri?: string | null;
  isPublicRemoteJoin?: boolean;
  remoteSeats?: number;
  durationMinutes: number;
  startClockWhenReady?: boolean;
  trafficConfig?: TrafficConfig | null;
  createdAt?: string;
  startedAt?: string | null;
  endedAt?: string | null;
}

export interface UpdateSessionInput {
  status?: SessionStatus;
  title?: string | null;
  zone?: string;
  serverMode?: string | null;
  serverConfig?: Record<string, unknown> | null;
  joinUri?: string | null;
  isPublicRemoteJoin?: boolean;
  remoteSeats?: number;
  durationMinutes?: number;
  startClockWhenReady?: boolean;
  trafficConfig?: TrafficConfig | null;
  startedAt?: string | null;
  endedAt?: string | null;
}

export interface SessionRigRecord {
  sessionId: string;
  rigId: string;
  driverId: string | null;
  carSlug: string;
  assignedAt: string;
  leftAt: string | null;
}

export interface AssignSessionRigInput {
  sessionId: string;
  rigId: string;
  driverId?: string | null;
  carSlug: string;
  assignedAt?: string;
}

function mapSession(row: SqlRow): SessionRecord {
  return {
    id: String(row.id),
    type: row.type as SessionType,
    mode: row.mode as SessionMode,
    status: row.status as SessionStatus,
    title: (row.title as string | null) ?? null,
    zone: String(row.zone),
    sim: row.sim as SimId,
    trackSlug: String(row.track_slug),
    carSlug: String(row.car_slug),
    serverMode: (row.server_mode as string | null) ?? null,
    serverConfig: parseJson<Record<string, unknown> | null>(
      row.server_config_json as string | null,
      null,
    ),
    joinUri: (row.join_uri as string | null) ?? null,
    isPublicRemoteJoin: intToBool(row.is_public_remote_join),
    remoteSeats: Number(row.remote_seats),
    durationMinutes: Number(row.duration_minutes),
    startClockWhenReady: intToBool(row.start_clock_when_ready),
    trafficConfig: parseJson<TrafficConfig | null>(
      row.traffic_config_json as string | null,
      null,
    ),
    createdAt: String(row.created_at),
    startedAt: (row.started_at as string | null) ?? null,
    endedAt: (row.ended_at as string | null) ?? null,
  };
}

function mapSessionRig(row: SqlRow): SessionRigRecord {
  return {
    sessionId: String(row.session_id),
    rigId: String(row.rig_id),
    driverId: (row.driver_id as string | null) ?? null,
    carSlug: String(row.car_slug),
    assignedAt: String(row.assigned_at),
    leftAt: (row.left_at as string | null) ?? null,
  };
}

export class SessionRepository {
  constructor(private readonly db: DatabaseSync) {}

  createSession(input: CreateSessionInput): SessionRecord {
    const id = input.id ?? newId();
    const createdAt = input.createdAt ?? nowIso();
    this.db
      .prepare(
        `INSERT INTO sessions (
          id, type, mode, status, title, zone, sim, track_slug, car_slug,
          server_mode, server_config_json, join_uri, is_public_remote_join, remote_seats,
          duration_minutes, start_clock_when_ready, traffic_config_json,
          created_at, started_at, ended_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.type,
        input.mode,
        input.status ?? "pending",
        input.title ?? null,
        input.zone ?? "main",
        input.sim,
        input.trackSlug,
        input.carSlug,
        input.serverMode ?? null,
        input.serverConfig ? JSON.stringify(input.serverConfig) : null,
        input.joinUri ?? null,
        boolToInt(input.isPublicRemoteJoin ?? false),
        input.remoteSeats ?? 0,
        input.durationMinutes,
        boolToInt(input.startClockWhenReady ?? true),
        input.trafficConfig ? JSON.stringify(input.trafficConfig) : null,
        createdAt,
        input.startedAt ?? null,
        input.endedAt ?? null,
      );
    return this.getSessionById(id)!;
  }

  getSessionById(id: string): SessionRecord | null {
    const row = asRow(this.db.prepare("SELECT * FROM sessions WHERE id = ?").get(id));
    return row ? mapSession(row) : null;
  }

  listSessions(filter?: {
    status?: SessionStatus;
    type?: SessionType;
    sim?: SimId;
    zone?: string;
  }): SessionRecord[] {
    const clauses: string[] = [];
    const params: SQLInputValue[] = [];
    if (filter?.status) {
      clauses.push("status = ?");
      params.push(filter.status);
    }
    if (filter?.type) {
      clauses.push("type = ?");
      params.push(filter.type);
    }
    if (filter?.sim) {
      clauses.push("sim = ?");
      params.push(filter.sim);
    }
    if (filter?.zone) {
      clauses.push("zone = ?");
      params.push(filter.zone);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    return asRows(
      this.db.prepare(`SELECT * FROM sessions ${where} ORDER BY created_at DESC`).all(...params),
    ).map(mapSession);
  }

  updateSession(id: string, patch: UpdateSessionInput): SessionRecord | null {
    const current = this.getSessionById(id);
    if (!current) return null;

    this.db
      .prepare(
        `UPDATE sessions SET
          status = ?,
          title = ?,
          zone = ?,
          server_mode = ?,
          server_config_json = ?,
          join_uri = ?,
          is_public_remote_join = ?,
          remote_seats = ?,
          duration_minutes = ?,
          start_clock_when_ready = ?,
          traffic_config_json = ?,
          started_at = ?,
          ended_at = ?
        WHERE id = ?`,
      )
      .run(
        patch.status ?? current.status,
        patch.title !== undefined ? patch.title : current.title,
        patch.zone ?? current.zone,
        patch.serverMode !== undefined ? patch.serverMode : current.serverMode,
        patch.serverConfig !== undefined
          ? patch.serverConfig
            ? JSON.stringify(patch.serverConfig)
            : null
          : current.serverConfig
            ? JSON.stringify(current.serverConfig)
            : null,
        patch.joinUri !== undefined ? patch.joinUri : current.joinUri,
        boolToInt(patch.isPublicRemoteJoin ?? current.isPublicRemoteJoin),
        patch.remoteSeats ?? current.remoteSeats,
        patch.durationMinutes ?? current.durationMinutes,
        boolToInt(patch.startClockWhenReady ?? current.startClockWhenReady),
        patch.trafficConfig !== undefined
          ? patch.trafficConfig
            ? JSON.stringify(patch.trafficConfig)
            : null
          : current.trafficConfig
            ? JSON.stringify(current.trafficConfig)
            : null,
        patch.startedAt !== undefined ? patch.startedAt : current.startedAt,
        patch.endedAt !== undefined ? patch.endedAt : current.endedAt,
        id,
      );
    return this.getSessionById(id);
  }

  assignRig(input: AssignSessionRigInput): SessionRigRecord {
    const assignedAt = input.assignedAt ?? nowIso();
    this.db
      .prepare(
        `INSERT INTO session_rigs (session_id, rig_id, driver_id, car_slug, assigned_at, left_at)
         VALUES (?, ?, ?, ?, ?, NULL)
         ON CONFLICT(session_id, rig_id) DO UPDATE SET
           driver_id = excluded.driver_id,
           car_slug = excluded.car_slug,
           assigned_at = excluded.assigned_at,
           left_at = NULL`,
      )
      .run(input.sessionId, input.rigId, input.driverId ?? null, input.carSlug, assignedAt);
    return this.getSessionRig(input.sessionId, input.rigId)!;
  }

  getSessionRig(sessionId: string, rigId: string): SessionRigRecord | null {
    const row = asRow(
      this.db
        .prepare("SELECT * FROM session_rigs WHERE session_id = ? AND rig_id = ?")
        .get(sessionId, rigId),
    );
    return row ? mapSessionRig(row) : null;
  }

  listSessionRigs(sessionId: string): SessionRigRecord[] {
    return asRows(
      this.db
        .prepare("SELECT * FROM session_rigs WHERE session_id = ? ORDER BY assigned_at ASC")
        .all(sessionId),
    ).map(mapSessionRig);
  }

  markRigLeft(sessionId: string, rigId: string, leftAt = nowIso()): SessionRigRecord | null {
    const result = this.db
      .prepare("UPDATE session_rigs SET left_at = ? WHERE session_id = ? AND rig_id = ?")
      .run(leftAt, sessionId, rigId);
    if (result.changes === 0) return null;
    return this.getSessionRig(sessionId, rigId);
  }
}
