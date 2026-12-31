/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type { SimId } from "@openpit/protocol";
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

export type OpenTrackMode = "laps" | "traffic";
export type OpenTrackGuestStatus = "queued" | "assigned" | "racing" | "paused" | "done";

export interface OpenTrackEventRecord {
  id: string;
  sessionId: string | null;
  name: string;
  mode: OpenTrackMode;
  sim: SimId;
  trackSlug: string;
  carSlug: string;
  rigIds: string[];
  minutesPerGuest: number;
  setupGapSeconds: number;
  autoAdvance: boolean;
  lives: number | null;
  status: string;
  leaderboardSlug: string | null;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
}

export interface CreateOpenTrackEventInput {
  id?: string;
  sessionId?: string | null;
  name: string;
  mode: OpenTrackMode;
  sim: SimId;
  trackSlug: string;
  carSlug: string;
  rigIds?: string[];
  minutesPerGuest: number;
  setupGapSeconds?: number;
  autoAdvance?: boolean;
  lives?: number | null;
  status?: string;
  leaderboardSlug?: string | null;
  createdAt?: string;
  startedAt?: string | null;
  endedAt?: string | null;
}

export interface UpdateOpenTrackEventInput {
  sessionId?: string | null;
  name?: string;
  rigIds?: string[];
  minutesPerGuest?: number;
  setupGapSeconds?: number;
  autoAdvance?: boolean;
  lives?: number | null;
  status?: string;
  leaderboardSlug?: string | null;
  startedAt?: string | null;
  endedAt?: string | null;
}

export interface OpenTrackGuestRecord {
  id: string;
  eventId: string;
  driverId: string | null;
  guestName: string;
  queueOrder: number;
  status: OpenTrackGuestStatus;
  assignedRigId: string | null;
  remainingMs: number | null;
  runsCompleted: number;
  bestLapMs: number | null;
  bestTrafficScore: number | null;
  createdAt: string;
}

export interface CreateOpenTrackGuestInput {
  id?: string;
  eventId: string;
  driverId?: string | null;
  guestName: string;
  queueOrder?: number;
  status?: OpenTrackGuestStatus;
  remainingMs?: number | null;
  createdAt?: string;
}

export interface UpdateOpenTrackGuestInput {
  driverId?: string | null;
  guestName?: string;
  queueOrder?: number;
  status?: OpenTrackGuestStatus;
  assignedRigId?: string | null;
  remainingMs?: number | null;
  runsCompleted?: number;
  bestLapMs?: number | null;
  bestTrafficScore?: number | null;
}

function mapEvent(row: SqlRow): OpenTrackEventRecord {
  return {
    id: String(row.id),
    sessionId: (row.session_id as string | null) ?? null,
    name: String(row.name),
    mode: row.mode as OpenTrackMode,
    sim: row.sim as SimId,
    trackSlug: String(row.track_slug),
    carSlug: String(row.car_slug),
    rigIds: parseJson<string[]>(row.rig_ids_json as string | null, []),
    minutesPerGuest: Number(row.minutes_per_guest),
    setupGapSeconds: Number(row.setup_gap_seconds),
    autoAdvance: intToBool(row.auto_advance),
    lives:
      row.lives === null || row.lives === undefined ? null : Number(row.lives),
    status: String(row.status),
    leaderboardSlug: (row.leaderboard_slug as string | null) ?? null,
    createdAt: String(row.created_at),
    startedAt: (row.started_at as string | null) ?? null,
    endedAt: (row.ended_at as string | null) ?? null,
  };
}

function mapGuest(row: SqlRow): OpenTrackGuestRecord {
  return {
    id: String(row.id),
    eventId: String(row.event_id),
    driverId: (row.driver_id as string | null) ?? null,
    guestName: String(row.guest_name),
    queueOrder: Number(row.queue_order),
    status: row.status as OpenTrackGuestStatus,
    assignedRigId: (row.assigned_rig_id as string | null) ?? null,
    remainingMs:
      row.remaining_ms === null || row.remaining_ms === undefined
        ? null
        : Number(row.remaining_ms),
    runsCompleted: Number(row.runs_completed),
    bestLapMs:
      row.best_lap_ms === null || row.best_lap_ms === undefined
        ? null
        : Number(row.best_lap_ms),
    bestTrafficScore:
      row.best_traffic_score === null || row.best_traffic_score === undefined
        ? null
        : Number(row.best_traffic_score),
    createdAt: String(row.created_at),
  };
}

export class OpenTrackRepository {
  constructor(private readonly db: DatabaseSync) {}

  createEvent(input: CreateOpenTrackEventInput): OpenTrackEventRecord {
    const id = input.id ?? newId();
    const createdAt = input.createdAt ?? nowIso();
    this.db
      .prepare(
        `INSERT INTO open_track_events (
          id, session_id, name, mode, sim, track_slug, car_slug, rig_ids_json,
          minutes_per_guest, setup_gap_seconds, auto_advance, lives, status,
          leaderboard_slug, created_at, started_at, ended_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.sessionId ?? null,
        input.name,
        input.mode,
        input.sim,
        input.trackSlug,
        input.carSlug,
        JSON.stringify(input.rigIds ?? []),
        input.minutesPerGuest,
        input.setupGapSeconds ?? 0,
        boolToInt(input.autoAdvance ?? true),
        input.lives ?? null,
        input.status ?? "draft",
        input.leaderboardSlug ?? null,
        createdAt,
        input.startedAt ?? null,
        input.endedAt ?? null,
      );
    return this.getEventById(id)!;
  }

  getEventById(id: string): OpenTrackEventRecord | null {
    const row = asRow(this.db.prepare("SELECT * FROM open_track_events WHERE id = ?").get(id));
    return row ? mapEvent(row) : null;
  }

  listEvents(status?: string): OpenTrackEventRecord[] {
    if (status) {
      return asRows(
        this.db
          .prepare("SELECT * FROM open_track_events WHERE status = ? ORDER BY created_at DESC")
          .all(status),
      ).map(mapEvent);
    }
    return asRows(
      this.db.prepare("SELECT * FROM open_track_events ORDER BY created_at DESC").all(),
    ).map(mapEvent);
  }

  updateEvent(id: string, patch: UpdateOpenTrackEventInput): OpenTrackEventRecord | null {
    const current = this.getEventById(id);
    if (!current) return null;

    this.db
      .prepare(
        `UPDATE open_track_events SET
          session_id = ?,
          name = ?,
          rig_ids_json = ?,
          minutes_per_guest = ?,
          setup_gap_seconds = ?,
          auto_advance = ?,
          lives = ?,
          status = ?,
          leaderboard_slug = ?,
          started_at = ?,
          ended_at = ?
        WHERE id = ?`,
      )
      .run(
        patch.sessionId !== undefined ? patch.sessionId : current.sessionId,
        patch.name ?? current.name,
        JSON.stringify(patch.rigIds ?? current.rigIds),
        patch.minutesPerGuest ?? current.minutesPerGuest,
        patch.setupGapSeconds ?? current.setupGapSeconds,
        boolToInt(patch.autoAdvance ?? current.autoAdvance),
        patch.lives !== undefined ? patch.lives : current.lives,
        patch.status ?? current.status,
        patch.leaderboardSlug !== undefined ? patch.leaderboardSlug : current.leaderboardSlug,
        patch.startedAt !== undefined ? patch.startedAt : current.startedAt,
        patch.endedAt !== undefined ? patch.endedAt : current.endedAt,
        id,
      );
    return this.getEventById(id);
  }

  addGuest(input: CreateOpenTrackGuestInput): OpenTrackGuestRecord {
    const id = input.id ?? newId();
    const createdAt = input.createdAt ?? nowIso();
    let queueOrder = input.queueOrder;
    if (queueOrder === undefined) {
      const maxRow = asRow(
        this.db
          .prepare(
            "SELECT COALESCE(MAX(queue_order), -1) AS max_order FROM open_track_guests WHERE event_id = ?",
          )
          .get(input.eventId),
      );
      queueOrder = Number(maxRow?.max_order ?? -1) + 1;
    }

    this.db
      .prepare(
        `INSERT INTO open_track_guests (
          id, event_id, driver_id, guest_name, queue_order, status, remaining_ms, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.eventId,
        input.driverId ?? null,
        input.guestName,
        queueOrder,
        input.status ?? "queued",
        input.remainingMs ?? null,
        createdAt,
      );
    return this.getGuestById(id)!;
  }

  getGuestById(id: string): OpenTrackGuestRecord | null {
    const row = asRow(this.db.prepare("SELECT * FROM open_track_guests WHERE id = ?").get(id));
    return row ? mapGuest(row) : null;
  }

  listGuests(eventId: string): OpenTrackGuestRecord[] {
    return asRows(
      this.db
        .prepare(
          "SELECT * FROM open_track_guests WHERE event_id = ? ORDER BY queue_order ASC, created_at ASC",
        )
        .all(eventId),
    ).map(mapGuest);
  }

  updateGuest(id: string, patch: UpdateOpenTrackGuestInput): OpenTrackGuestRecord | null {
    const current = this.getGuestById(id);
    if (!current) return null;

    this.db
      .prepare(
        `UPDATE open_track_guests SET
          driver_id = ?,
          guest_name = ?,
          queue_order = ?,
          status = ?,
          assigned_rig_id = ?,
          remaining_ms = ?,
          runs_completed = ?,
          best_lap_ms = ?,
          best_traffic_score = ?
        WHERE id = ?`,
      )
      .run(
        patch.driverId !== undefined ? patch.driverId : current.driverId,
        patch.guestName ?? current.guestName,
        patch.queueOrder ?? current.queueOrder,
        patch.status ?? current.status,
        patch.assignedRigId !== undefined ? patch.assignedRigId : current.assignedRigId,
        patch.remainingMs !== undefined ? patch.remainingMs : current.remainingMs,
        patch.runsCompleted ?? current.runsCompleted,
        patch.bestLapMs !== undefined ? patch.bestLapMs : current.bestLapMs,
        patch.bestTrafficScore !== undefined ? patch.bestTrafficScore : current.bestTrafficScore,
        id,
      );
    return this.getGuestById(id);
  }

  reorderGuests(eventId: string, orderedGuestIds: string[]): OpenTrackGuestRecord[] {
    return withTransaction(this.db, () => {
      const stmt = this.db.prepare(
        "UPDATE open_track_guests SET queue_order = ? WHERE id = ? AND event_id = ?",
      );
      const seen = new Set<string>();
      let order = 0;
      for (const guestId of orderedGuestIds) {
        if (seen.has(guestId)) continue;
        seen.add(guestId);
        stmt.run(order, guestId, eventId);
        order += 1;
      }
      // Keep any unmentioned guests appended in their existing relative order.
      const remaining = this.listGuests(eventId).filter((g) => !seen.has(g.id));
      for (const guest of remaining) {
        stmt.run(order, guest.id, eventId);
        order += 1;
      }
      return this.listGuests(eventId);
    });
  }

  moveGuest(guestId: string, newQueueOrder: number): OpenTrackGuestRecord[] {
    return withTransaction(this.db, () => {
      const target = this.getGuestById(guestId);
      if (!target) return [];
      const others = this.listGuests(target.eventId).filter((g) => g.id !== guestId);
      const clamped = Math.max(0, Math.min(newQueueOrder, others.length));
      others.splice(clamped, 0, target);
      return this.reorderGuests(
        target.eventId,
        others.map((g) => g.id),
      );
    });
  }

  pauseGuest(guestId: string, remainingMs: number): OpenTrackGuestRecord | null {
    return this.updateGuest(guestId, {
      status: "paused",
      remainingMs: Math.max(0, remainingMs),
      assignedRigId: null,
    });
  }

  advanceRig(
    eventId: string,
    rigId: string,
  ): { completed: OpenTrackGuestRecord | null; assigned: OpenTrackGuestRecord | null } {
    return withTransaction(this.db, () => {
      const currentRow = asRow(
        this.db
          .prepare(
            `SELECT * FROM open_track_guests
             WHERE event_id = ? AND assigned_rig_id = ? AND status IN ('assigned', 'racing')
             LIMIT 1`,
          )
          .get(eventId, rigId),
      );

      let completed: OpenTrackGuestRecord | null = null;
      if (currentRow) {
        const current = mapGuest(currentRow);
        completed = this.updateGuest(current.id, {
          status: "done",
          assignedRigId: null,
          remainingMs: 0,
          runsCompleted: current.runsCompleted + 1,
        });
      }

      const nextRow = asRow(
        this.db
          .prepare(
            `SELECT * FROM open_track_guests
             WHERE event_id = ? AND status IN ('queued', 'paused')
             ORDER BY queue_order ASC, created_at ASC
             LIMIT 1`,
          )
          .get(eventId),
      );

      let assigned: OpenTrackGuestRecord | null = null;
      if (nextRow) {
        const nextParams: SQLInputValue[] = [rigId, String(nextRow.id)];
        this.db
          .prepare(
            "UPDATE open_track_guests SET status = 'assigned', assigned_rig_id = ? WHERE id = ?",
          )
          .run(...nextParams);
        assigned = this.getGuestById(String(nextRow.id));
      }

      return { completed, assigned };
    });
  }
}
