/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { DatabaseSync } from "node:sqlite";
import type { FastifyInstance } from "fastify";
import { SimId } from "@openpit/protocol";
import { HubError } from "../errors.js";
import {
  buildDriverKey,
  clampLimit,
  clampOffset,
  parseBooleanParam,
  safeJsonArray,
} from "../query.js";

export interface LeaderboardFilter {
  sim?: SimId;
  trackSlug?: string;
  carSlug?: string;
  carClass?: string;
  venueSlug?: string;
  officialOnly?: boolean;
  fixedSetupOnly?: boolean;
  limit: number;
  offset: number;
}

interface JoinedLapRow {
  id: string;
  lap_id: string;
  venue_slug: string;
  venue_name: string;
  venue_color: string | null;
  venue_verified: number;
  driver_public_id: string;
  driver_handle: string;
  passport_id: string | null;
  sim: SimId;
  track_slug: string;
  car_slug: string;
  car_class: string | null;
  lap_time_ms: number;
  sector_times_json: string;
  verified_content: number;
  fixed_setup: number;
  assists_used_json: string;
  recorded_at: string;
}

export interface GlobalLeaderboardEntry {
  position: number;
  id: string;
  lapId: string;
  venueSlug: string;
  venueName: string;
  venueColor: string | null;
  venueVerified: boolean;
  driverPublicId: string;
  driverHandle: string;
  passportId: string | null;
  sim: SimId;
  trackSlug: string;
  carSlug: string;
  carClass: string | null;
  lapTimeMs: number;
  sectorTimesMs: number[];
  verifiedContent: boolean;
  fixedSetup: boolean;
  assistsUsed: string[];
  recordedAt: string;
}

/**
 * Exact strict wire contract accepted by venue-server's HubPullEntrySchema.strict().
 */
export interface HubPullEntryDto {
  id: string;
  lapId: string;
  venueSlug: string;
  venueName: string;
  driverPublicId: string;
  driverHandle: string;
  passportId: string | null;
  sim: SimId;
  trackSlug: string;
  carSlug: string;
  carClass: string | null;
  lapTimeMs: number;
  sectorTimesMs: number[];
  verifiedContent: boolean;
  fixedSetup: boolean;
  assistsUsed: string[];
  recordedAt: string;
}

export function parseStrictSimParam(value: unknown): SimId | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const parsed = SimId.safeParse(trimmed);
  if (!parsed.success) {
    throw new HubError("INVALID_SIM", `Unsupported sim identifier "${trimmed}"`, 400);
  }
  return parsed.data;
}

export function parseLeaderboardFilter(
  query: Record<string, unknown> | undefined,
): LeaderboardFilter {
  const q = query ?? {};
  const filter: LeaderboardFilter = {
    limit: clampLimit(q.limit, 100, 500),
    offset: clampOffset(q.offset),
  };

  const sim = parseStrictSimParam(q.sim);
  if (sim) filter.sim = sim;
  if (typeof q.trackSlug === "string" && q.trackSlug.trim()) {
    filter.trackSlug = q.trackSlug.trim();
  }
  if (typeof q.carSlug === "string" && q.carSlug.trim()) {
    filter.carSlug = q.carSlug.trim();
  }
  if (typeof q.carClass === "string" && q.carClass.trim()) {
    filter.carClass = q.carClass.trim();
  }
  if (typeof q.venueSlug === "string" && q.venueSlug.trim()) {
    filter.venueSlug = q.venueSlug.trim().toLowerCase();
  }
  const officialOnly = parseBooleanParam(q.officialOnly);
  if (officialOnly !== undefined) filter.officialOnly = officialOnly;
  const fixedSetupOnly = parseBooleanParam(q.fixedSetupOnly);
  if (fixedSetupOnly !== undefined) filter.fixedSetupOnly = fixedSetupOnly;

  return filter;
}

export function queryBestLapsByCombo(
  db: DatabaseSync,
  filter: Pick<
    LeaderboardFilter,
    "sim" | "trackSlug" | "carSlug" | "carClass" | "venueSlug" | "officialOnly" | "fixedSetupOnly"
  >,
): JoinedLapRow[] {
  const where: string[] = [
    "v.status = 'approved'",
    "v.visible = 1",
    "gl.is_valid = 1",
    "gl.retracted = 0",
  ];
  const params: Array<string | number> = [];

  if (filter.sim) {
    where.push("gl.sim = ?");
    params.push(filter.sim);
  }
  if (filter.trackSlug) {
    where.push("gl.track_slug = ?");
    params.push(filter.trackSlug);
  }
  if (filter.carSlug) {
    where.push("gl.car_slug = ?");
    params.push(filter.carSlug);
  }
  if (filter.carClass) {
    where.push("gl.car_class = ?");
    params.push(filter.carClass);
  }
  if (filter.venueSlug) {
    where.push("gl.venue_slug = ?");
    params.push(filter.venueSlug);
  }
  if (filter.officialOnly) {
    where.push("gl.verified_content = 1");
  }
  if (filter.fixedSetupOnly) {
    where.push("gl.fixed_setup = 1");
  }

  const rows = db
    .prepare(
      `SELECT
        gl.id,
        gl.lap_id,
        gl.venue_slug,
        v.name AS venue_name,
        v.color AS venue_color,
        v.verified_badge AS venue_verified,
        gl.driver_public_id,
        gl.driver_handle,
        gl.passport_id,
        gl.sim,
        gl.track_slug,
        gl.car_slug,
        gl.car_class,
        gl.lap_time_ms,
        gl.sector_times_json,
        gl.verified_content,
        gl.fixed_setup,
        gl.assists_used_json,
        gl.recorded_at
       FROM global_laps gl
       JOIN venues v ON v.slug = gl.venue_slug
       WHERE ${where.join(" AND ")}
       ORDER BY gl.lap_time_ms ASC, gl.recorded_at ASC, gl.id ASC`,
    )
    .all(...params) as unknown as JoinedLapRow[];

  // Keep best lap per (driverKey, sim, track, car) so linked passports merge across venues
  // while unlinked drivers remain strictly venue-scoped.
  const seen = new Set<string>();
  const best: JoinedLapRow[] = [];
  for (const row of rows) {
    const driverKey = buildDriverKey(row.passport_id, row.venue_slug, row.driver_public_id);
    const key = `${driverKey}|${row.sim}|${row.track_slug}|${row.car_slug}`;
    if (seen.has(key)) continue;
    seen.add(key);
    best.push(row);
  }

  return best;
}

export function queryGlobalLeaderboard(
  db: DatabaseSync,
  filter: LeaderboardFilter,
): { entries: GlobalLeaderboardEntry[]; total: number } {
  const best = queryBestLapsByCombo(db, filter);
  const sliced = best.slice(filter.offset, filter.offset + filter.limit);
  const entries: GlobalLeaderboardEntry[] = sliced.map((row, idx) => ({
    position: filter.offset + idx + 1,
    id: row.id,
    lapId: row.lap_id,
    venueSlug: row.venue_slug,
    venueName: row.venue_name,
    venueColor: row.venue_color,
    venueVerified: row.venue_verified === 1,
    driverPublicId: row.driver_public_id,
    driverHandle: row.driver_handle,
    passportId: row.passport_id,
    sim: row.sim,
    trackSlug: row.track_slug,
    carSlug: row.car_slug,
    carClass: row.car_class,
    lapTimeMs: row.lap_time_ms,
    sectorTimesMs: safeJsonArray<number>(row.sector_times_json),
    verifiedContent: row.verified_content === 1,
    fixedSetup: row.fixed_setup === 1,
    assistsUsed: safeJsonArray<string>(row.assists_used_json),
    recordedAt: row.recorded_at,
  }));

  return { entries, total: best.length };
}

function toPullEntry(entry: GlobalLeaderboardEntry): HubPullEntryDto {
  return {
    id: entry.id,
    lapId: entry.lapId,
    venueSlug: entry.venueSlug,
    venueName: entry.venueName,
    driverPublicId: entry.driverPublicId,
    driverHandle: entry.driverHandle,
    passportId: entry.passportId,
    sim: entry.sim,
    trackSlug: entry.trackSlug,
    carSlug: entry.carSlug,
    carClass: entry.carClass,
    lapTimeMs: entry.lapTimeMs,
    sectorTimesMs: entry.sectorTimesMs,
    verifiedContent: entry.verifiedContent,
    fixedSetup: entry.fixedSetup,
    assistsUsed: entry.assistsUsed,
    recordedAt: entry.recordedAt,
  };
}

export function registerLeaderboardRoutes(
  app: FastifyInstance,
  deps: {
    db: DatabaseSync;
    now: () => number;
  },
): void {
  const { db, now } = deps;

  app.get("/api/v1/leaderboards", async (request) => {
    const filter = parseLeaderboardFilter(request.query as Record<string, unknown> | undefined);
    const result = queryGlobalLeaderboard(db, filter);
    return {
      entries: result.entries,
      total: result.total,
      limit: filter.limit,
      offset: filter.offset,
      generatedAt: new Date(now()).toISOString(),
    };
  });

  // Strict DTO matching venue-server's HubPullEntrySchema.strict() (no UI metadata keys).
  app.get("/api/v1/leaderboards/pull", async (request) => {
    const filter = parseLeaderboardFilter(request.query as Record<string, unknown> | undefined);
    const result = queryGlobalLeaderboard(db, filter);
    return {
      entries: result.entries.map(toPullEntry),
      total: result.total,
      limit: filter.limit,
      offset: filter.offset,
      generatedAt: new Date(now()).toISOString(),
    };
  });

  app.get("/api/v1/catalog", async (request) => {
    const query = (request.query ?? {}) as Record<string, unknown>;
    const sim = parseStrictSimParam(query.sim);
    const rows = sim
      ? (db
          .prepare(
            "SELECT kind, sim, slug, display_name, official FROM canonical_content WHERE sim = ? ORDER BY kind, display_name",
          )
          .all(sim) as Array<{
          kind: "track" | "car";
          sim: string;
          slug: string;
          display_name: string;
          official: number;
        }>)
      : (db
          .prepare(
            "SELECT kind, sim, slug, display_name, official FROM canonical_content ORDER BY sim, kind, display_name",
          )
          .all() as Array<{
          kind: "track" | "car";
          sim: string;
          slug: string;
          display_name: string;
          official: number;
        }>);

    return {
      tracks: rows
        .filter((r) => r.kind === "track")
        .map((r) => ({ sim: r.sim, slug: r.slug, name: r.display_name, official: r.official === 1 })),
      cars: rows
        .filter((r) => r.kind === "car")
        .map((r) => ({ sim: r.sim, slug: r.slug, name: r.display_name, official: r.official === 1 })),
    };
  });
}
