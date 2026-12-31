/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { toPublicDriver, type LeaderboardOrientation, type SimId } from "@openpit/protocol";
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

export type BoardMode = "laps" | "traffic";

export interface LeaderboardFilters {
  sim?: SimId;
  trackSlug?: string;
  carSlug?: string;
  carClass?: string;
  organizationId?: string;
  organizationSlug?: string;
  from?: string;
  to?: string;
  verifiedOnly?: boolean;
  fixedSetupOnly?: boolean;
  includeEventGuests?: boolean;
}

export interface LeaderboardRecord {
  id: string;
  slug: string;
  title: string;
  mode: BoardMode;
  orientation: LeaderboardOrientation;
  theme: Record<string, unknown>;
  filters: LeaderboardFilters;
  includeGlobalTimes: boolean;
  maxRows: number;
  sponsorLogos: string[];
  createdAt: string;
  updatedAt: string;
}

export interface CreateLeaderboardInput {
  id?: string;
  slug: string;
  title: string;
  mode: BoardMode;
  orientation?: LeaderboardOrientation;
  theme?: Record<string, unknown>;
  filters?: LeaderboardFilters;
  includeGlobalTimes?: boolean;
  maxRows?: number;
  sponsorLogos?: string[];
  createdAt?: string;
  updatedAt?: string;
}

export interface UpdateLeaderboardInput {
  slug?: string;
  title?: string;
  mode?: BoardMode;
  orientation?: LeaderboardOrientation;
  theme?: Record<string, unknown>;
  filters?: LeaderboardFilters;
  includeGlobalTimes?: boolean;
  maxRows?: number;
  sponsorLogos?: string[];
}

export interface LeaderboardQueryOptions extends LeaderboardFilters {
  includeGlobalTimes?: boolean;
  maxRows?: number;
}

export interface LeaderboardQueryEntry {
  rank: number;
  driverPublicId: string;
  displayName: string;
  driverHandle: string;
  passportId: string | null;
  organizationName: string | null;
  isGlobal: boolean;
  venueSlug: string | null;
  venueName: string | null;
  sim: SimId;
  trackSlug: string;
  carSlug: string;
  carClass: string | null;
  lapTimeMs: number | null;
  gapMs: number | null;
  sectorTimesMs: number[];
  score: number | null;
  maxCombo: number | null;
  topSpeedKmh: number | null;
  verifiedContent: boolean;
  fixedSetup: boolean;
  recordedAt: string;
}

function mapBoard(row: SqlRow): LeaderboardRecord {
  return {
    id: String(row.id),
    slug: String(row.slug),
    title: String(row.title),
    mode: row.mode as BoardMode,
    orientation: row.orientation as LeaderboardOrientation,
    theme: parseJson<Record<string, unknown>>(row.theme_json as string | null, {}),
    filters: parseJson<LeaderboardFilters>(row.filters_json as string | null, {}),
    includeGlobalTimes: intToBool(row.include_global_times),
    maxRows: Number(row.max_rows),
    sponsorLogos: parseJson<string[]>(row.sponsor_logos_json as string | null, []),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export class LeaderboardRepository {
  constructor(private readonly db: DatabaseSync) {}

  createBoard(input: CreateLeaderboardInput): LeaderboardRecord {
    const id = input.id ?? newId();
    const createdAt = input.createdAt ?? nowIso();
    const updatedAt = input.updatedAt ?? createdAt;

    this.db
      .prepare(
        `INSERT INTO leaderboards (
          id, slug, title, mode, orientation, theme_json, filters_json,
          include_global_times, max_rows, sponsor_logos_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.slug,
        input.title,
        input.mode,
        input.orientation ?? "landscape",
        JSON.stringify(input.theme ?? {}),
        JSON.stringify(input.filters ?? {}),
        boolToInt(input.includeGlobalTimes ?? false),
        input.maxRows ?? 15,
        JSON.stringify(input.sponsorLogos ?? []),
        createdAt,
        updatedAt,
      );
    return this.getBoardById(id)!;
  }

  getBoardById(id: string): LeaderboardRecord | null {
    const row = asRow(this.db.prepare("SELECT * FROM leaderboards WHERE id = ?").get(id));
    return row ? mapBoard(row) : null;
  }

  getBoardBySlug(slug: string): LeaderboardRecord | null {
    const row = asRow(this.db.prepare("SELECT * FROM leaderboards WHERE slug = ?").get(slug));
    return row ? mapBoard(row) : null;
  }

  listBoards(): LeaderboardRecord[] {
    return asRows(
      this.db.prepare("SELECT * FROM leaderboards ORDER BY title ASC").all(),
    ).map(mapBoard);
  }

  updateBoard(id: string, patch: UpdateLeaderboardInput): LeaderboardRecord | null {
    const current = this.getBoardById(id);
    if (!current) return null;

    this.db
      .prepare(
        `UPDATE leaderboards SET
          slug = ?,
          title = ?,
          mode = ?,
          orientation = ?,
          theme_json = ?,
          filters_json = ?,
          include_global_times = ?,
          max_rows = ?,
          sponsor_logos_json = ?,
          updated_at = ?
        WHERE id = ?`,
      )
      .run(
        patch.slug ?? current.slug,
        patch.title ?? current.title,
        patch.mode ?? current.mode,
        patch.orientation ?? current.orientation,
        JSON.stringify(patch.theme ?? current.theme),
        JSON.stringify(patch.filters ?? current.filters),
        boolToInt(patch.includeGlobalTimes ?? current.includeGlobalTimes),
        patch.maxRows ?? current.maxRows,
        JSON.stringify(patch.sponsorLogos ?? current.sponsorLogos),
        nowIso(),
        id,
      );
    return this.getBoardById(id);
  }

  deleteBoard(id: string): boolean {
    return this.db.prepare("DELETE FROM leaderboards WHERE id = ?").run(id).changes > 0;
  }

  queryLeaderboard(
    board: LeaderboardRecord,
    options?: LeaderboardQueryOptions,
  ): LeaderboardQueryEntry[] {
    const definedOptions: Partial<LeaderboardQueryOptions> = {};
    if (options) {
      for (const [key, value] of Object.entries(options)) {
        if (value !== undefined) {
          (definedOptions as Record<string, unknown>)[key] = value;
        }
      }
    }
    const filters: LeaderboardFilters = { ...board.filters, ...definedOptions };
    const includeGlobal = definedOptions.includeGlobalTimes ?? board.includeGlobalTimes;
    const maxRows = definedOptions.maxRows ?? board.maxRows;
    if (maxRows <= 0) return [];

    if (board.mode === "traffic") {
      return this.queryTrafficBoard(filters, maxRows);
    }
    return this.queryLapBoard(filters, includeGlobal, maxRows);
  }

  private queryLapBoard(
    filters: LeaderboardFilters,
    includeGlobal: boolean,
    maxRows: number,
  ): LeaderboardQueryEntry[] {
    const localClauses = ["l.is_valid = 1"];
    const localParams: SQLInputValue[] = [];

    if (filters.sim) {
      localClauses.push("l.sim = ?");
      localParams.push(filters.sim);
    }
    if (filters.trackSlug) {
      localClauses.push("l.track_slug = ?");
      localParams.push(filters.trackSlug);
    }
    if (filters.carSlug) {
      localClauses.push("l.car_slug = ?");
      localParams.push(filters.carSlug);
    }
    if (filters.carClass) {
      localClauses.push("l.car_class = ?");
      localParams.push(filters.carClass);
    }
    if (filters.organizationId) {
      localClauses.push("d.organization_id = ?");
      localParams.push(filters.organizationId);
    }
    if (filters.organizationSlug) {
      localClauses.push("o.slug = ?");
      localParams.push(filters.organizationSlug);
    }
    if (filters.from) {
      localClauses.push("l.recorded_at >= ?");
      localParams.push(filters.from);
    }
    if (filters.to) {
      localClauses.push("l.recorded_at <= ?");
      localParams.push(filters.to);
    }
    if (filters.verifiedOnly) {
      localClauses.push("l.verified_content = 1");
    }
    if (filters.fixedSetupOnly) {
      localClauses.push("l.fixed_setup = 1");
    }
    if (filters.includeEventGuests === false) {
      localClauses.push("l.is_event_guest = 0");
    }

    const localRows = asRows(
      this.db
        .prepare(
          `SELECT
            l.id,
            l.driver_id,
            l.sim,
            l.track_slug,
            l.car_slug,
            l.car_class,
            l.lap_time_ms,
            l.sector_times_json,
            l.verified_content,
            l.fixed_setup,
            l.recorded_at,
            d.public_id AS driver_public_id,
            d.display_name AS driver_display_name,
            d.handle AS driver_handle,
            d.passport_id AS driver_passport_id,
            o.name AS organization_name
           FROM laps l
           LEFT JOIN drivers d ON d.id = l.driver_id
           LEFT JOIN organizations o ON o.id = d.organization_id
           WHERE ${localClauses.join(" AND ")}
           ORDER BY l.lap_time_ms ASC, l.recorded_at ASC`,
        )
        .all(...localParams),
    );

    const bestByDriver = new Map<string, Omit<LeaderboardQueryEntry, "rank" | "gapMs">>();

    const consider = (key: string, candidate: Omit<LeaderboardQueryEntry, "rank" | "gapMs">) => {
      const existing = bestByDriver.get(key);
      if (
        !existing ||
        candidate.lapTimeMs! < existing.lapTimeMs! ||
        (candidate.lapTimeMs === existing.lapTimeMs && candidate.recordedAt < existing.recordedAt)
      ) {
        bestByDriver.set(key, candidate);
      }
    };

    for (const row of localRows) {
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
            organizationName: null,
          };

      const identityKey = pub.passportId
        ? `passport:${pub.passportId}`
        : `local:${row.driver_id ? String(row.driver_id) : String(row.id)}`;

      consider(identityKey, {
        driverPublicId: pub.publicId,
        displayName: pub.displayName,
        driverHandle: pub.handle,
        passportId: pub.passportId ?? null,
        organizationName: pub.organizationName ?? null,
        isGlobal: false,
        venueSlug: null,
        venueName: null,
        sim: row.sim as SimId,
        trackSlug: String(row.track_slug),
        carSlug: String(row.car_slug),
        carClass: (row.car_class as string | null) ?? null,
        lapTimeMs: Number(row.lap_time_ms),
        sectorTimesMs: parseJson<number[]>(row.sector_times_json as string | null, []),
        score: null,
        maxCombo: null,
        topSpeedKmh: null,
        verifiedContent: intToBool(row.verified_content),
        fixedSetup: intToBool(row.fixed_setup),
        recordedAt: String(row.recorded_at),
      });
    }

    const hasOrgFilter = Boolean(filters.organizationId || filters.organizationSlug);
    if (includeGlobal && !hasOrgFilter) {
      const globalClauses: string[] = [];
      const globalParams: SQLInputValue[] = [];
      if (filters.sim) {
        globalClauses.push("sim = ?");
        globalParams.push(filters.sim);
      }
      if (filters.trackSlug) {
        globalClauses.push("track_slug = ?");
        globalParams.push(filters.trackSlug);
      }
      if (filters.carSlug) {
        globalClauses.push("car_slug = ?");
        globalParams.push(filters.carSlug);
      }
      if (filters.carClass) {
        globalClauses.push("car_class = ?");
        globalParams.push(filters.carClass);
      }
      if (filters.from) {
        globalClauses.push("recorded_at >= ?");
        globalParams.push(filters.from);
      }
      if (filters.to) {
        globalClauses.push("recorded_at <= ?");
        globalParams.push(filters.to);
      }
      if (filters.verifiedOnly) {
        globalClauses.push("verified_content = 1");
      }
      if (filters.fixedSetupOnly) {
        globalClauses.push("fixed_setup = 1");
      }

      const globalWhere = globalClauses.length > 0 ? `WHERE ${globalClauses.join(" AND ")}` : "";
      const globalRows = asRows(
        this.db
          .prepare(
            `SELECT
              venue_slug, venue_name, driver_public_id, driver_handle, passport_id,
              sim, track_slug, car_slug, car_class, lap_time_ms, sector_times_json,
              verified_content, fixed_setup, recorded_at
             FROM hub_global_cache
             ${globalWhere}
             ORDER BY lap_time_ms ASC, recorded_at ASC`,
          )
          .all(...globalParams),
      );

      for (const row of globalRows) {
        const pub = toPublicDriver({
          publicId: String(row.driver_public_id),
          displayName: String(row.driver_handle),
          handle: String(row.driver_handle),
          passportId: (row.passport_id as string | null) ?? null,
          organizationName: null,
        });

        const identityKey = pub.passportId
          ? `passport:${pub.passportId}`
          : `global:${String(row.venue_slug)}:${pub.publicId}`;

        consider(identityKey, {
          driverPublicId: pub.publicId,
          displayName: pub.displayName,
          driverHandle: pub.handle,
          passportId: pub.passportId ?? null,
          organizationName: null,
          isGlobal: true,
          venueSlug: String(row.venue_slug),
          venueName: String(row.venue_name),
          sim: row.sim as SimId,
          trackSlug: String(row.track_slug),
          carSlug: String(row.car_slug),
          carClass: (row.car_class as string | null) ?? null,
          lapTimeMs: Number(row.lap_time_ms),
          sectorTimesMs: parseJson<number[]>(row.sector_times_json as string | null, []),
          score: null,
          maxCombo: null,
          topSpeedKmh: null,
          verifiedContent: intToBool(row.verified_content),
          fixedSetup: intToBool(row.fixed_setup),
          recordedAt: String(row.recorded_at),
        });
      }
    }

    const sorted = [...bestByDriver.values()]
      .sort((a, b) => {
        if (a.lapTimeMs! !== b.lapTimeMs!) return a.lapTimeMs! - b.lapTimeMs!;
        return a.recordedAt.localeCompare(b.recordedAt);
      })
      .slice(0, maxRows);

    const bestMs = sorted.length > 0 ? sorted[0].lapTimeMs! : 0;
    return sorted.map((entry, idx) => ({
      ...entry,
      rank: idx + 1,
      gapMs: entry.lapTimeMs! - bestMs,
    }));
  }

  private queryTrafficBoard(
    filters: LeaderboardFilters,
    maxRows: number,
  ): LeaderboardQueryEntry[] {
    const clauses = ["t.is_valid = 1"];
    const params: SQLInputValue[] = [];

    if (filters.sim) {
      clauses.push("t.sim = ?");
      params.push(filters.sim);
    }
    if (filters.trackSlug) {
      clauses.push("t.track_slug = ?");
      params.push(filters.trackSlug);
    }
    if (filters.carSlug) {
      clauses.push("t.car_slug = ?");
      params.push(filters.carSlug);
    }
    if (filters.organizationId) {
      clauses.push("d.organization_id = ?");
      params.push(filters.organizationId);
    }
    if (filters.organizationSlug) {
      clauses.push("o.slug = ?");
      params.push(filters.organizationSlug);
    }
    if (filters.from) {
      clauses.push("t.started_at >= ?");
      params.push(filters.from);
    }
    if (filters.to) {
      clauses.push("t.started_at <= ?");
      params.push(filters.to);
    }
    if (filters.includeEventGuests === false) {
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

    const seen = new Set<string>();
    const results: LeaderboardQueryEntry[] = [];

    for (const row of rows) {
      const driverKey = row.driver_id ? String(row.driver_id) : `run:${String(row.id)}`;
      if (seen.has(driverKey)) continue;
      seen.add(driverKey);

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
            organizationName: null,
          };

      results.push({
        rank: results.length + 1,
        driverPublicId: pub.publicId,
        displayName: pub.displayName,
        driverHandle: pub.handle,
        passportId: pub.passportId ?? null,
        organizationName: pub.organizationName ?? null,
        isGlobal: false,
        venueSlug: null,
        venueName: null,
        sim: row.sim as SimId,
        trackSlug: String(row.track_slug),
        carSlug: String(row.car_slug),
        carClass: null,
        lapTimeMs: null,
        gapMs: null,
        sectorTimesMs: [],
        score: Number(row.score),
        maxCombo: Number(row.max_combo),
        topSpeedKmh: Number(row.top_speed_kmh),
        verifiedContent: false,
        fixedSetup: false,
        recordedAt: String(row.started_at),
      });

      if (results.length >= maxRows) break;
    }

    return results;
  }
}
