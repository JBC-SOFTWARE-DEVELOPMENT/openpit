/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { generateClaimCode, hashPassword, verifyPassword } from "../auth.js";
import type { InterVenueFrozenResultRow, PassportRow } from "../db.js";
import { HubError } from "../errors.js";
import {
  buildDriverKey,
  isUniqueConstraintError,
  pointsForPosition,
  safeJsonArray,
} from "../query.js";
import { parseLeaderboardFilter, queryBestLapsByCombo } from "./leaderboards.js";

const HandleSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9_-]{1,39}$/, "Handle must be 2-40 alphanumeric, dash, or underscore characters");

const CreatePassportBodySchema = z
  .object({
    handle: HandleSchema,
    displayName: z.string().trim().min(1).max(80),
    homeVenueSlug: z.string().trim().toLowerCase().min(1).max(80).nullable().optional(),
  })
  .strict();

const ClaimPassportBodySchema = z
  .object({
    handle: HandleSchema,
    claimCode: z.string().trim().min(4).max(64),
  })
  .strict();

function toSafePassport(row: PassportRow, claimed: boolean) {
  return {
    passportId: row.id,
    handle: row.handle,
    displayName: row.display_name,
    homeVenueSlug: row.home_venue_slug,
    claimed,
    createdAt: row.created_at,
  };
}

const CLAIM_WINDOW_MS = 60_000;
const CLAIM_MAX_ATTEMPTS = 20;

export function registerPassportRoutes(
  app: FastifyInstance,
  deps: {
    db: DatabaseSync;
    now: () => number;
  },
): void {
  const { db, now } = deps;
  const dummyHash = hashPassword("OP-DUMMY-CLAIM-CODE");
  const claimAttempts = new Map<string, number[]>();

  function checkClaimRateLimit(ip: string): boolean {
    const currentMs = now();
    const cutoff = currentMs - CLAIM_WINDOW_MS;
    if (claimAttempts.size > 128) {
      for (const [key, timestamps] of claimAttempts) {
        const alive = timestamps.filter((ts) => ts > cutoff);
        if (alive.length === 0) claimAttempts.delete(key);
        else claimAttempts.set(key, alive);
      }
    }
    const recent = (claimAttempts.get(ip) ?? []).filter((ts) => ts > cutoff);
    if (recent.length >= CLAIM_MAX_ATTEMPTS) {
      claimAttempts.set(ip, recent);
      return false;
    }
    recent.push(currentMs);
    claimAttempts.set(ip, recent);
    return true;
  }

  app.post("/api/v1/passports", async (request, reply) => {
    const body = CreatePassportBodySchema.parse(request.body);
    const passportId = `op_${randomBytes(12).toString("hex")}`;
    const claimCode = generateClaimCode();
    const claimCodeHash = hashPassword(claimCode);
    const createdAt = new Date(now()).toISOString();

    try {
      db.prepare(
        `INSERT INTO passports (id, handle, display_name, claim_code_hash, home_venue_slug, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(
        passportId,
        body.handle,
        body.displayName,
        claimCodeHash,
        body.homeVenueSlug ?? null,
        createdAt,
      );
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new HubError("HANDLE_TAKEN", `Passport handle "${body.handle}" is already taken`, 409);
      }
      throw err;
    }

    const row = db
      .prepare("SELECT * FROM passports WHERE id = ?")
      .get(passportId) as unknown as PassportRow;

    // One-time claimCode returned ONLY on creation; DB stores scrypt hash.
    return reply.code(201).send({
      passport: toSafePassport(row, false),
      claimCode,
    });
  });

  app.post("/api/v1/passports/claim", async (request) => {
    if (!checkClaimRateLimit(request.ip || "local")) {
      throw new HubError("RATE_LIMITED", "Too many passport claim attempts", 429);
    }

    const body = ClaimPassportBodySchema.parse(request.body);
    const row = db
      .prepare("SELECT * FROM passports WHERE handle = ?")
      .get(body.handle) as unknown as PassportRow | undefined;

    const valid = verifyPassword(body.claimCode, row?.claim_code_hash ?? dummyHash);
    if (!row || !valid) {
      throw new HubError("INVALID_CLAIM_CODE", "Invalid handle or claim code", 401);
    }

    return {
      ok: true,
      passport: toSafePassport(row, true),
    };
  });

  app.get("/api/v1/drivers/:handle", async (request, reply) => {
    const { handle } = request.params as { handle: string };
    const normalized = handle.trim().toLowerCase();
    const passport = db
      .prepare("SELECT * FROM passports WHERE handle = ?")
      .get(normalized) as unknown as PassportRow | undefined;

    if (!passport) {
      return reply.code(404).send({ error: "Driver passport not found" });
    }

    const allBest = queryBestLapsByCombo(db, {});
    const passportLaps = allBest.filter((lap) => lap.passport_id === passport.id);

    // Compute combo leaderboard points earned across approved venues
    const comboGroups = new Map<string, typeof allBest>();
    for (const row of allBest) {
      const key = `${row.sim}|${row.track_slug}|${row.car_slug}`;
      const list = comboGroups.get(key) ?? [];
      list.push(row);
      comboGroups.set(key, list);
    }

    let comboPoints = 0;
    for (const list of comboGroups.values()) {
      list.forEach((entry, index) => {
        if (entry.passport_id === passport.id) {
          comboPoints += pointsForPosition(index + 1);
        }
      });
    }

    const frozenRows = db
      .prepare(
        `SELECT f.*, r.name AS round_name, c.title AS competition_title
         FROM inter_venue_frozen_results f
         JOIN inter_venue_rounds r ON r.id = f.round_id
         JOIN inter_venue_competitions c ON c.id = f.competition_id
         WHERE f.passport_id = ?
         ORDER BY f.frozen_at DESC`,
      )
      .all(passport.id) as unknown as Array<
      InterVenueFrozenResultRow & { round_name: string; competition_title: string }
    >;

    const seriesPoints = frozenRows.reduce((sum, r) => sum + Number(r.points_awarded), 0);
    const venuesSet = new Set<string>();
    for (const lap of passportLaps) venuesSet.add(lap.venue_slug);
    for (const fr of frozenRows) venuesSet.add(fr.venue_slug);

    const bestLaps = passportLaps.map((lap) => ({
      lapId: lap.lap_id,
      venueSlug: lap.venue_slug,
      venueName: lap.venue_name,
      venueColor: lap.venue_color,
      sim: lap.sim,
      trackSlug: lap.track_slug,
      carSlug: lap.car_slug,
      carClass: lap.car_class,
      lapTimeMs: lap.lap_time_ms,
      sectorTimesMs: safeJsonArray<number>(lap.sector_times_json),
      verifiedContent: lap.verified_content === 1,
      fixedSetup: lap.fixed_setup === 1,
      recordedAt: lap.recorded_at,
    }));

    return {
      driver: {
        passportId: passport.id,
        handle: passport.handle,
        displayName: passport.display_name,
        homeVenueSlug: passport.home_venue_slug,
        venuesRaced: Array.from(venuesSet).sort(),
        lapCount: bestLaps.length,
        comboPoints,
        seriesPoints,
        totalPoints: comboPoints + seriesPoints,
        bestLaps,
        frozenResults: frozenRows.map((fr) => ({
          competitionId: fr.competition_id,
          competitionTitle: fr.competition_title,
          roundId: fr.round_id,
          roundName: fr.round_name,
          venueSlug: fr.venue_slug,
          bestLapMs: fr.best_lap_ms,
          position: fr.position,
          pointsAwarded: fr.points_awarded,
          frozenAt: fr.frozen_at,
        })),
      },
    };
  });

  app.get("/api/v1/rankings", async (request) => {
    const filter = parseLeaderboardFilter(request.query as Record<string, unknown> | undefined);
    const best = queryBestLapsByCombo(db, filter);

    const passportRows = db
      .prepare("SELECT id, handle, display_name FROM passports")
      .all() as Array<{ id: string; handle: string; display_name: string }>;
    const passportMeta = new Map(passportRows.map((p) => [p.id, p]));

    const comboGroups = new Map<string, typeof best>();
    for (const row of best) {
      const key = `${row.sim}|${row.track_slug}|${row.car_slug}`;
      const list = comboGroups.get(key) ?? [];
      list.push(row);
      comboGroups.set(key, list);
    }

    interface RankingAcc {
      driverKey: string;
      passportId: string | null;
      driverHandle: string;
      displayName: string;
      venues: Set<string>;
      combosRaced: number;
      wins: number;
      podiums: number;
      comboPoints: number;
      frozenSeriesPoints: number;
      bestLapMs: number;
    }

    const byDriver = new Map<string, RankingAcc>();
    for (const list of comboGroups.values()) {
      list.forEach((row, index) => {
        const position = index + 1;
        const driverKey = buildDriverKey(row.passport_id, row.venue_slug, row.driver_public_id);
        let acc = byDriver.get(driverKey);
        if (!acc) {
          const meta = row.passport_id ? passportMeta.get(row.passport_id) : undefined;
          acc = {
            driverKey,
            passportId: row.passport_id,
            driverHandle: meta?.handle ?? row.driver_handle,
            displayName: meta?.display_name ?? row.driver_handle,
            venues: new Set<string>(),
            combosRaced: 0,
            wins: 0,
            podiums: 0,
            comboPoints: 0,
            frozenSeriesPoints: 0,
            bestLapMs: row.lap_time_ms,
          };
          byDriver.set(driverKey, acc);
        }
        acc.venues.add(row.venue_slug);
        acc.combosRaced += 1;
        if (position === 1) acc.wins += 1;
        if (position <= 3) acc.podiums += 1;
        acc.comboPoints += pointsForPosition(position);
        if (row.lap_time_ms < acc.bestLapMs) acc.bestLapMs = row.lap_time_ms;
      });
    }

    // Include immutable inter-venue series points when unfiltered by a single track/car.
    if (!filter.trackSlug && !filter.carSlug && !filter.carClass) {
      const frozenSql = filter.sim
        ? `SELECT f.driver_key, f.passport_id, f.driver_handle, f.venue_slug, f.best_lap_ms, f.points_awarded
           FROM inter_venue_frozen_results f
           JOIN inter_venue_competitions c ON c.id = f.competition_id
           WHERE c.sim = ?`
        : `SELECT f.driver_key, f.passport_id, f.driver_handle, f.venue_slug, f.best_lap_ms, f.points_awarded
           FROM inter_venue_frozen_results f`;
      const frozenRows = (
        filter.sim ? db.prepare(frozenSql).all(filter.sim) : db.prepare(frozenSql).all()
      ) as Array<{
        driver_key: string;
        passport_id: string | null;
        driver_handle: string;
        venue_slug: string;
        best_lap_ms: number;
        points_awarded: number;
      }>;

      for (const fr of frozenRows) {
        const key = fr.passport_id ? `passport:${fr.passport_id}` : fr.driver_key;
        const acc = byDriver.get(key);
        if (acc) {
          acc.frozenSeriesPoints += Number(fr.points_awarded);
          acc.venues.add(fr.venue_slug);
        }
      }
    }

    const sorted = Array.from(byDriver.values())
      .map((acc) => ({
        driverKey: acc.driverKey,
        passportId: acc.passportId,
        driverHandle: acc.driverHandle,
        displayName: acc.displayName,
        venues: Array.from(acc.venues).sort(),
        venueCount: acc.venues.size,
        combosRaced: acc.combosRaced,
        wins: acc.wins,
        podiums: acc.podiums,
        comboPoints: acc.comboPoints,
        frozenSeriesPoints: acc.frozenSeriesPoints,
        totalPoints: acc.comboPoints + acc.frozenSeriesPoints,
        bestLapMs: acc.bestLapMs,
      }))
      .sort((a, b) => {
        if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
        if (b.wins !== a.wins) return b.wins - a.wins;
        if (b.combosRaced !== a.combosRaced) return b.combosRaced - a.combosRaced;
        return a.bestLapMs - b.bestLapMs;
      });

    const sliced = sorted.slice(filter.offset, filter.offset + filter.limit).map((row, idx) => ({
      rank: filter.offset + idx + 1,
      ...row,
    }));

    return {
      rankings: sliced,
      total: sorted.length,
      limit: filter.limit,
      offset: filter.offset,
      generatedAt: new Date(now()).toISOString(),
    };
  });
}
