/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type { LeagueFormat, SimId } from "@openpit/protocol";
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

export type ChallengeAccessScope = "venue" | "remote" | "both";
export type ChallengeStatus = "draft" | "active" | "closed";
export type LeagueRoundStage =
  | "checkin"
  | "practice"
  | "qualifying"
  | "heats"
  | "mains"
  | "feature"
  | "complete";

export interface ChallengeRecord {
  id: string;
  title: string;
  sim: SimId;
  trackSlug: string;
  carSlug: string;
  carClass: string | null;
  startsAt: string;
  endsAt: string;
  accessScope: ChallengeAccessScope;
  conditions: Record<string, unknown>;
  rules: Record<string, unknown>;
  prizesText: string | null;
  status: ChallengeStatus;
  leaderboardSlug: string | null;
  createdAt: string;
}

export interface CreateChallengeInput {
  id?: string;
  title: string;
  sim: SimId;
  trackSlug: string;
  carSlug: string;
  carClass?: string | null;
  startsAt: string;
  endsAt: string;
  accessScope?: ChallengeAccessScope;
  conditions?: Record<string, unknown>;
  rules?: Record<string, unknown>;
  prizesText?: string | null;
  status?: ChallengeStatus;
  leaderboardSlug?: string | null;
  createdAt?: string;
}

export interface UpdateChallengeInput {
  title?: string;
  carClass?: string | null;
  startsAt?: string;
  endsAt?: string;
  accessScope?: ChallengeAccessScope;
  conditions?: Record<string, unknown>;
  rules?: Record<string, unknown>;
  prizesText?: string | null;
  status?: ChallengeStatus;
  leaderboardSlug?: string | null;
}

export interface LeagueRecord {
  id: string;
  name: string;
  sim: SimId;
  format: LeagueFormat;
  points: number[];
  rules: Record<string, unknown>;
  status: string;
  createdAt: string;
}

export interface CreateLeagueInput {
  id?: string;
  name: string;
  sim: SimId;
  format: LeagueFormat;
  points?: number[];
  rules?: Record<string, unknown>;
  status?: string;
  createdAt?: string;
}

export interface UpdateLeagueInput {
  name?: string;
  format?: LeagueFormat;
  points?: number[];
  rules?: Record<string, unknown>;
  status?: string;
}

export interface LeagueEntryRecord {
  id: string;
  leagueId: string;
  driverId: string;
  carSlug: string | null;
  checkedIn: boolean;
  heatNumber: number | null;
  seedOrder: number | null;
  createdAt: string;
}

export interface AddLeagueEntryInput {
  id?: string;
  leagueId: string;
  driverId: string;
  carSlug?: string | null;
  checkedIn?: boolean;
  heatNumber?: number | null;
  seedOrder?: number | null;
  createdAt?: string;
}

export interface UpdateLeagueEntryInput {
  carSlug?: string | null;
  checkedIn?: boolean;
  heatNumber?: number | null;
  seedOrder?: number | null;
}

export interface LeagueRoundRecord {
  id: string;
  leagueId: string;
  roundNumber: number;
  name: string;
  trackSlug: string;
  carSlug: string | null;
  stage: LeagueRoundStage;
  sessionId: string | null;
  startedAt: string | null;
  completedAt: string | null;
}

export interface CreateLeagueRoundInput {
  id?: string;
  leagueId: string;
  roundNumber: number;
  name: string;
  trackSlug: string;
  carSlug?: string | null;
  stage?: LeagueRoundStage;
  sessionId?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
}

export interface UpdateLeagueRoundInput {
  name?: string;
  trackSlug?: string;
  carSlug?: string | null;
  stage?: LeagueRoundStage;
  sessionId?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
}

export interface LeagueResultRecord {
  id: string;
  roundId: string;
  leagueId: string;
  driverId: string;
  position: number;
  bestLapMs: number | null;
  totalTimeMs: number | null;
  penaltySeconds: number;
  disqualified: boolean;
  pointsAwarded: number;
  stageLabel: string | null;
}

export interface RecordLeagueResultInput {
  id?: string;
  roundId: string;
  leagueId: string;
  driverId: string;
  position: number;
  bestLapMs?: number | null;
  totalTimeMs?: number | null;
  penaltySeconds?: number;
  disqualified?: boolean;
  pointsAwarded?: number;
  stageLabel?: string | null;
}

export interface LeagueStandingRow {
  rank: number;
  driverId: string;
  driverPublicId: string;
  displayName: string;
  handle: string;
  points: number;
  roundsEntered: number;
  wins: number;
  podiums: number;
  bestLapMs: number | null;
}

function mapChallenge(row: SqlRow): ChallengeRecord {
  return {
    id: String(row.id),
    title: String(row.title),
    sim: row.sim as SimId,
    trackSlug: String(row.track_slug),
    carSlug: String(row.car_slug),
    carClass: (row.car_class as string | null) ?? null,
    startsAt: String(row.starts_at),
    endsAt: String(row.ends_at),
    accessScope: row.access_scope as ChallengeAccessScope,
    conditions: parseJson<Record<string, unknown>>(row.conditions_json as string | null, {}),
    rules: parseJson<Record<string, unknown>>(row.rules_json as string | null, {}),
    prizesText: (row.prizes_text as string | null) ?? null,
    status: row.status as ChallengeStatus,
    leaderboardSlug: (row.leaderboard_slug as string | null) ?? null,
    createdAt: String(row.created_at),
  };
}

function mapLeague(row: SqlRow): LeagueRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    sim: row.sim as SimId,
    format: row.format as LeagueFormat,
    points: parseJson<number[]>(row.points_json as string | null, []),
    rules: parseJson<Record<string, unknown>>(row.rules_json as string | null, {}),
    status: String(row.status),
    createdAt: String(row.created_at),
  };
}

function mapEntry(row: SqlRow): LeagueEntryRecord {
  return {
    id: String(row.id),
    leagueId: String(row.league_id),
    driverId: String(row.driver_id),
    carSlug: (row.car_slug as string | null) ?? null,
    checkedIn: intToBool(row.checked_in),
    heatNumber:
      row.heat_number === null || row.heat_number === undefined
        ? null
        : Number(row.heat_number),
    seedOrder:
      row.seed_order === null || row.seed_order === undefined
        ? null
        : Number(row.seed_order),
    createdAt: String(row.created_at),
  };
}

function mapRound(row: SqlRow): LeagueRoundRecord {
  return {
    id: String(row.id),
    leagueId: String(row.league_id),
    roundNumber: Number(row.round_number),
    name: String(row.name),
    trackSlug: String(row.track_slug),
    carSlug: (row.car_slug as string | null) ?? null,
    stage: row.stage as LeagueRoundStage,
    sessionId: (row.session_id as string | null) ?? null,
    startedAt: (row.started_at as string | null) ?? null,
    completedAt: (row.completed_at as string | null) ?? null,
  };
}

function mapResult(row: SqlRow): LeagueResultRecord {
  return {
    id: String(row.id),
    roundId: String(row.round_id),
    leagueId: String(row.league_id),
    driverId: String(row.driver_id),
    position: Number(row.position),
    bestLapMs:
      row.best_lap_ms === null || row.best_lap_ms === undefined
        ? null
        : Number(row.best_lap_ms),
    totalTimeMs:
      row.total_time_ms === null || row.total_time_ms === undefined
        ? null
        : Number(row.total_time_ms),
    penaltySeconds: Number(row.penalty_seconds),
    disqualified: intToBool(row.disqualified),
    pointsAwarded: Number(row.points_awarded),
    stageLabel: (row.stage_label as string | null) ?? null,
  };
}

export class CompetitionRepository {
  constructor(private readonly db: DatabaseSync) {}

  createChallenge(input: CreateChallengeInput): ChallengeRecord {
    const id = input.id ?? newId();
    const createdAt = input.createdAt ?? nowIso();
    this.db
      .prepare(
        `INSERT INTO challenges (
          id, title, sim, track_slug, car_slug, car_class, starts_at, ends_at,
          access_scope, conditions_json, rules_json, prizes_text, status,
          leaderboard_slug, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.title,
        input.sim,
        input.trackSlug,
        input.carSlug,
        input.carClass ?? null,
        input.startsAt,
        input.endsAt,
        input.accessScope ?? "both",
        JSON.stringify(input.conditions ?? {}),
        JSON.stringify(input.rules ?? {}),
        input.prizesText ?? null,
        input.status ?? "draft",
        input.leaderboardSlug ?? null,
        createdAt,
      );
    return this.getChallengeById(id)!;
  }

  getChallengeById(id: string): ChallengeRecord | null {
    const row = asRow(this.db.prepare("SELECT * FROM challenges WHERE id = ?").get(id));
    return row ? mapChallenge(row) : null;
  }

  listChallenges(status?: ChallengeStatus): ChallengeRecord[] {
    if (status) {
      return asRows(
        this.db
          .prepare("SELECT * FROM challenges WHERE status = ? ORDER BY starts_at DESC")
          .all(status),
      ).map(mapChallenge);
    }
    return asRows(
      this.db.prepare("SELECT * FROM challenges ORDER BY starts_at DESC").all(),
    ).map(mapChallenge);
  }

  updateChallenge(id: string, patch: UpdateChallengeInput): ChallengeRecord | null {
    const current = this.getChallengeById(id);
    if (!current) return null;
    this.db
      .prepare(
        `UPDATE challenges SET
          title = ?, car_class = ?, starts_at = ?, ends_at = ?, access_scope = ?,
          conditions_json = ?, rules_json = ?, prizes_text = ?, status = ?, leaderboard_slug = ?
        WHERE id = ?`,
      )
      .run(
        patch.title ?? current.title,
        patch.carClass !== undefined ? patch.carClass : current.carClass,
        patch.startsAt ?? current.startsAt,
        patch.endsAt ?? current.endsAt,
        patch.accessScope ?? current.accessScope,
        JSON.stringify(patch.conditions ?? current.conditions),
        JSON.stringify(patch.rules ?? current.rules),
        patch.prizesText !== undefined ? patch.prizesText : current.prizesText,
        patch.status ?? current.status,
        patch.leaderboardSlug !== undefined ? patch.leaderboardSlug : current.leaderboardSlug,
        id,
      );
    return this.getChallengeById(id);
  }

  deleteChallenge(id: string): boolean {
    return this.db.prepare("DELETE FROM challenges WHERE id = ?").run(id).changes > 0;
  }

  createLeague(input: CreateLeagueInput): LeagueRecord {
    const id = input.id ?? newId();
    const createdAt = input.createdAt ?? nowIso();
    this.db
      .prepare(
        `INSERT INTO leagues (id, name, sim, format, points_json, rules_json, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.name,
        input.sim,
        input.format,
        JSON.stringify(input.points ?? [25, 18, 15, 12, 10, 8, 6, 4, 2, 1]),
        JSON.stringify(input.rules ?? {}),
        input.status ?? "draft",
        createdAt,
      );
    return this.getLeagueById(id)!;
  }

  getLeagueById(id: string): LeagueRecord | null {
    const row = asRow(this.db.prepare("SELECT * FROM leagues WHERE id = ?").get(id));
    return row ? mapLeague(row) : null;
  }

  listLeagues(status?: string): LeagueRecord[] {
    if (status) {
      return asRows(
        this.db
          .prepare("SELECT * FROM leagues WHERE status = ? ORDER BY created_at DESC")
          .all(status),
      ).map(mapLeague);
    }
    return asRows(this.db.prepare("SELECT * FROM leagues ORDER BY created_at DESC").all()).map(
      mapLeague,
    );
  }

  updateLeague(id: string, patch: UpdateLeagueInput): LeagueRecord | null {
    const current = this.getLeagueById(id);
    if (!current) return null;
    this.db
      .prepare(
        `UPDATE leagues SET name = ?, format = ?, points_json = ?, rules_json = ?, status = ?
         WHERE id = ?`,
      )
      .run(
        patch.name ?? current.name,
        patch.format ?? current.format,
        JSON.stringify(patch.points ?? current.points),
        JSON.stringify(patch.rules ?? current.rules),
        patch.status ?? current.status,
        id,
      );
    return this.getLeagueById(id);
  }

  deleteLeague(id: string): boolean {
    return this.db.prepare("DELETE FROM leagues WHERE id = ?").run(id).changes > 0;
  }

  addLeagueEntry(input: AddLeagueEntryInput): LeagueEntryRecord {
    const id = input.id ?? newId();
    const createdAt = input.createdAt ?? nowIso();
    this.db
      .prepare(
        `INSERT INTO league_entries (
          id, league_id, driver_id, car_slug, checked_in, heat_number, seed_order, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.leagueId,
        input.driverId,
        input.carSlug ?? null,
        boolToInt(input.checkedIn ?? false),
        input.heatNumber ?? null,
        input.seedOrder ?? null,
        createdAt,
      );
    const row = asRow(this.db.prepare("SELECT * FROM league_entries WHERE id = ?").get(id));
    return mapEntry(row!);
  }

  listLeagueEntries(leagueId: string): LeagueEntryRecord[] {
    return asRows(
      this.db
        .prepare(
          "SELECT * FROM league_entries WHERE league_id = ? ORDER BY seed_order ASC, created_at ASC",
        )
        .all(leagueId),
    ).map(mapEntry);
  }

  updateLeagueEntry(id: string, patch: UpdateLeagueEntryInput): LeagueEntryRecord | null {
    const existingRow = asRow(this.db.prepare("SELECT * FROM league_entries WHERE id = ?").get(id));
    if (!existingRow) return null;
    const current = mapEntry(existingRow);

    this.db
      .prepare(
        `UPDATE league_entries SET
          car_slug = ?, checked_in = ?, heat_number = ?, seed_order = ?
         WHERE id = ?`,
      )
      .run(
        patch.carSlug !== undefined ? patch.carSlug : current.carSlug,
        boolToInt(patch.checkedIn ?? current.checkedIn),
        patch.heatNumber !== undefined ? patch.heatNumber : current.heatNumber,
        patch.seedOrder !== undefined ? patch.seedOrder : current.seedOrder,
        id,
      );
    const row = asRow(this.db.prepare("SELECT * FROM league_entries WHERE id = ?").get(id));
    return row ? mapEntry(row) : null;
  }

  removeLeagueEntry(id: string): boolean {
    return this.db.prepare("DELETE FROM league_entries WHERE id = ?").run(id).changes > 0;
  }

  createLeagueRound(input: CreateLeagueRoundInput): LeagueRoundRecord {
    const id = input.id ?? newId();
    this.db
      .prepare(
        `INSERT INTO league_rounds (
          id, league_id, round_number, name, track_slug, car_slug, stage,
          session_id, started_at, completed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.leagueId,
        input.roundNumber,
        input.name,
        input.trackSlug,
        input.carSlug ?? null,
        input.stage ?? "checkin",
        input.sessionId ?? null,
        input.startedAt ?? null,
        input.completedAt ?? null,
      );
    return this.getLeagueRoundById(id)!;
  }

  getLeagueRoundById(id: string): LeagueRoundRecord | null {
    const row = asRow(this.db.prepare("SELECT * FROM league_rounds WHERE id = ?").get(id));
    return row ? mapRound(row) : null;
  }

  listLeagueRounds(leagueId: string): LeagueRoundRecord[] {
    return asRows(
      this.db
        .prepare("SELECT * FROM league_rounds WHERE league_id = ? ORDER BY round_number ASC")
        .all(leagueId),
    ).map(mapRound);
  }

  updateLeagueRound(id: string, patch: UpdateLeagueRoundInput): LeagueRoundRecord | null {
    const current = this.getLeagueRoundById(id);
    if (!current) return null;
    this.db
      .prepare(
        `UPDATE league_rounds SET
          name = ?, track_slug = ?, car_slug = ?, stage = ?,
          session_id = ?, started_at = ?, completed_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.name ?? current.name,
        patch.trackSlug ?? current.trackSlug,
        patch.carSlug !== undefined ? patch.carSlug : current.carSlug,
        patch.stage ?? current.stage,
        patch.sessionId !== undefined ? patch.sessionId : current.sessionId,
        patch.startedAt !== undefined ? patch.startedAt : current.startedAt,
        patch.completedAt !== undefined ? patch.completedAt : current.completedAt,
        id,
      );
    return this.getLeagueRoundById(id);
  }

  recordLeagueResult(input: RecordLeagueResultInput): LeagueResultRecord {
    const id = input.id ?? newId();
    this.db
      .prepare(
        `INSERT INTO league_results (
          id, round_id, league_id, driver_id, position, best_lap_ms,
          total_time_ms, penalty_seconds, disqualified, points_awarded, stage_label
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(round_id, driver_id) DO UPDATE SET
          position = excluded.position,
          best_lap_ms = excluded.best_lap_ms,
          total_time_ms = excluded.total_time_ms,
          penalty_seconds = excluded.penalty_seconds,
          disqualified = excluded.disqualified,
          points_awarded = excluded.points_awarded,
          stage_label = excluded.stage_label`,
      )
      .run(
        id,
        input.roundId,
        input.leagueId,
        input.driverId,
        input.position,
        input.bestLapMs ?? null,
        input.totalTimeMs ?? null,
        input.penaltySeconds ?? 0,
        boolToInt(input.disqualified ?? false),
        input.pointsAwarded ?? 0,
        input.stageLabel ?? null,
      );
    const row = asRow(
      this.db
        .prepare("SELECT * FROM league_results WHERE round_id = ? AND driver_id = ?")
        .get(input.roundId, input.driverId),
    );
    return mapResult(row!);
  }

  listLeagueResults(filter: { leagueId?: string; roundId?: string }): LeagueResultRecord[] {
    const clauses: string[] = [];
    const params: SQLInputValue[] = [];
    if (filter.leagueId) {
      clauses.push("league_id = ?");
      params.push(filter.leagueId);
    }
    if (filter.roundId) {
      clauses.push("round_id = ?");
      params.push(filter.roundId);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    return asRows(
      this.db.prepare(`SELECT * FROM league_results ${where} ORDER BY position ASC`).all(...params),
    ).map(mapResult);
  }

  computeStandings(leagueId: string): LeagueStandingRow[] {
    const rows = asRows(
      this.db
        .prepare(
          `SELECT
            d.id AS driver_id,
            d.public_id AS driver_public_id,
            d.display_name AS display_name,
            d.handle AS handle,
            COALESCE(SUM(CASE WHEN lr.disqualified = 0 THEN lr.points_awarded ELSE 0 END), 0) AS points,
            COUNT(lr.id) AS rounds_entered,
            COALESCE(SUM(CASE WHEN lr.disqualified = 0 AND lr.position = 1 THEN 1 ELSE 0 END), 0) AS wins,
            COALESCE(SUM(CASE WHEN lr.disqualified = 0 AND lr.position <= 3 THEN 1 ELSE 0 END), 0) AS podiums,
            MIN(CASE WHEN lr.disqualified = 0 THEN lr.best_lap_ms ELSE NULL END) AS best_lap_ms
           FROM league_results lr
           INNER JOIN drivers d ON d.id = lr.driver_id
           WHERE lr.league_id = ?
           GROUP BY d.id, d.public_id, d.display_name, d.handle
           ORDER BY points DESC, wins DESC, podiums DESC, COALESCE(best_lap_ms, 999999999) ASC, d.handle ASC`,
        )
        .all(leagueId),
    );

    return rows.map((row, idx) => ({
      rank: idx + 1,
      driverId: String(row.driver_id),
      driverPublicId: String(row.driver_public_id),
      displayName: String(row.display_name),
      handle: String(row.handle),
      points: Number(row.points),
      roundsEntered: Number(row.rounds_entered),
      wins: Number(row.wins),
      podiums: Number(row.podiums),
      bestLapMs:
        row.best_lap_ms === null || row.best_lap_ms === undefined
          ? null
          : Number(row.best_lap_ms),
    }));
  }
}
