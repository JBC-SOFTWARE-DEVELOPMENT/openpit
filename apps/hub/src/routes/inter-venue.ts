/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { SimId } from "@openpit/protocol";
import { generateInviteCode, readHeaderString, verifyHmacRequest } from "../auth.js";
import {
  withTransaction,
  type HubVenueRow,
  type InterVenueCompetitionRow,
  type InterVenueFrozenResultRow,
  type InterVenueParticipantRow,
  type InterVenueRoundRow,
} from "../db.js";
import { HubError } from "../errors.js";
import {
  buildDriverKey,
  DEFAULT_POINTS_TABLE,
  isUniqueConstraintError,
  pointsForPosition,
  safeJsonArray,
} from "../query.js";

const SlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/);

const HexColorSchema = z
  .string()
  .trim()
  .regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/);

const RulesSchema = z
  .object({
    trackSlug: z.string().trim().min(1).max(120).optional(),
    carSlug: z.string().trim().min(1).max(120).optional(),
    carClass: z.string().trim().min(1).max(64).optional(),
    officialOnly: z.boolean().optional(),
    fixedSetupOnly: z.boolean().optional(),
  })
  .strict();

const RoundInputSchema = z
  .object({
    roundNumber: z.number().int().positive().optional(),
    name: z.string().trim().min(1).max(120),
    trackSlug: z.string().trim().min(1).max(120),
    carSlug: z.string().trim().min(1).max(120).nullable().optional(),
    carClass: z.string().trim().min(1).max(64).nullable().optional(),
    fixedSetupOnly: z.boolean().default(false),
    startsAt: z.string().datetime().nullable().optional(),
    endsAt: z.string().datetime().nullable().optional(),
  })
  .strict();

const CreateCompetitionBodySchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    hostVenueSlug: SlugSchema,
    hostVenueColor: HexColorSchema.optional(),
    kind: z.enum(["shared_board", "points_series"]).default("points_series"),
    sim: SimId,
    rules: RulesSchema.default({}),
    pointsTable: z.array(z.number().int().nonnegative().max(1000)).min(1).max(50).optional(),
    rounds: z.array(RoundInputSchema).max(50).default([]),
  })
  .strict();

const JoinCompetitionBodySchema = z
  .object({
    inviteCode: z.string().trim().min(4).max(32),
    venueSlug: SlugSchema,
    venueColor: HexColorSchema.optional(),
  })
  .strict();

type InterVenueActor = { kind: "admin" } | { kind: "venue"; venue: HubVenueRow };

function requireAdminOrApprovedVenue(
  request: FastifyRequest,
  db: DatabaseSync,
  nowMs: number,
  expectedVenueSlug?: string,
): InterVenueActor {
  if (request.hubAdmin !== null) {
    return { kind: "admin" };
  }

  const venueSlug = readHeaderString(request, "x-openpit-venue")?.toLowerCase() ?? null;
  const tsHeader = readHeaderString(request, "x-openpit-timestamp");
  const sigHeader = readHeaderString(request, "x-openpit-signature");
  if (!venueSlug || !tsHeader || !sigHeader) {
    throw new HubError(
      "UNAUTHORIZED",
      "Hub admin session or valid venue HMAC headers required",
      401,
    );
  }

  const venue = db
    .prepare("SELECT * FROM venues WHERE slug = ?")
    .get(venueSlug) as unknown as HubVenueRow | undefined;

  if (!venue || !verifyHmacRequest(request, venue, nowMs)) {
    throw new HubError("INVALID_SIGNATURE", "HMAC signature verification failed", 401);
  }

  if (venue.status !== "approved") {
    throw new HubError(
      "VENUE_NOT_APPROVED",
      `Venue "${venueSlug}" is ${venue.status} and cannot manage inter-venue rooms`,
      403,
    );
  }

  if (expectedVenueSlug && venue.slug !== expectedVenueSlug.toLowerCase()) {
    throw new HubError(
      "FORBIDDEN",
      `Authenticated venue "${venue.slug}" is not authorized to act for "${expectedVenueSlug}"`,
      403,
    );
  }

  return { kind: "venue", venue };
}

function canViewInviteCode(
  request: FastifyRequest,
  db: DatabaseSync,
  nowMs: number,
  hostVenueSlug: string,
): boolean {
  if (request.hubAdmin !== null) return true;
  const venueSlug = readHeaderString(request, "x-openpit-venue")?.toLowerCase() ?? null;
  if (!venueSlug || venueSlug !== hostVenueSlug.toLowerCase()) return false;
  const venue = db
    .prepare("SELECT * FROM venues WHERE slug = ?")
    .get(venueSlug) as unknown as HubVenueRow | undefined;
  if (!venue || venue.status !== "approved") return false;
  return verifyHmacRequest(request, venue, nowMs);
}

function assertApprovedVenueExists(db: DatabaseSync, venueSlug: string): void {
  const venue = db
    .prepare("SELECT status FROM venues WHERE slug = ?")
    .get(venueSlug.toLowerCase()) as { status: string } | undefined;
  if (!venue) {
    throw new HubError("VENUE_NOT_FOUND", `Venue "${venueSlug}" is not registered`, 404);
  }
  if (venue.status !== "approved") {
    throw new HubError(
      "VENUE_NOT_APPROVED",
      `Venue "${venueSlug}" is ${venue.status} and cannot participate`,
      403,
    );
  }
}

interface CompetitionRules {
  trackSlug?: string;
  carSlug?: string;
  carClass?: string;
  officialOnly?: boolean;
  fixedSetupOnly?: boolean;
}

interface ComputedStandingRow {
  position: number;
  driverKey: string;
  driverHandle: string;
  passportId: string | null;
  venueSlug: string;
  bestLapMs: number;
  pointsAwarded: number;
  frozenAt?: string;
}

function parseRules(raw: string): CompetitionRules {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as CompetitionRules) : {};
  } catch {
    return {};
  }
}

function computeLiveStandings(
  db: DatabaseSync,
  comp: InterVenueCompetitionRow,
  participantSlugs: string[],
  filter: {
    trackSlug?: string;
    carSlug?: string | null;
    carClass?: string | null;
    fixedSetupOnly?: boolean;
    startsAt?: string | null;
    endsAt?: string | null;
  },
): ComputedStandingRow[] {
  if (participantSlugs.length === 0) return [];
  const rules = parseRules(comp.rules_json);
  const pointsTable = safeJsonArray<number>(comp.points_json);
  const placeholders = participantSlugs.map(() => "?").join(", ");
  const where: string[] = [
    "v.status = 'approved'",
    "v.visible = 1",
    "gl.is_valid = 1",
    "gl.retracted = 0",
    "gl.sim = ?",
    `gl.venue_slug IN (${placeholders})`,
  ];
  const params: Array<string | number> = [comp.sim, ...participantSlugs];

  const trackSlug = filter.trackSlug ?? rules.trackSlug;
  if (trackSlug) {
    where.push("gl.track_slug = ?");
    params.push(trackSlug);
  }
  const carSlug = filter.carSlug !== undefined ? filter.carSlug : rules.carSlug;
  if (carSlug) {
    where.push("gl.car_slug = ?");
    params.push(carSlug);
  }
  const carClass = filter.carClass !== undefined ? filter.carClass : rules.carClass;
  if (carClass) {
    where.push("gl.car_class = ?");
    params.push(carClass);
  }
  if (rules.officialOnly) {
    where.push("gl.verified_content = 1");
  }
  if (filter.fixedSetupOnly || rules.fixedSetupOnly) {
    where.push("gl.fixed_setup = 1");
  }
  if (filter.startsAt) {
    where.push("gl.recorded_at >= ?");
    params.push(filter.startsAt);
  }
  if (filter.endsAt) {
    where.push("gl.recorded_at <= ?");
    params.push(filter.endsAt);
  }

  const rows = db
    .prepare(
      `SELECT gl.venue_slug, gl.driver_public_id, gl.driver_handle, gl.passport_id, gl.lap_time_ms, gl.recorded_at
       FROM global_laps gl
       JOIN venues v ON v.slug = gl.venue_slug
       WHERE ${where.join(" AND ")}
       ORDER BY gl.lap_time_ms ASC, gl.recorded_at ASC, gl.id ASC`,
    )
    .all(...params) as Array<{
    venue_slug: string;
    driver_public_id: string;
    driver_handle: string;
    passport_id: string | null;
    lap_time_ms: number;
    recorded_at: string;
  }>;

  const seen = new Set<string>();
  const best: ComputedStandingRow[] = [];
  for (const row of rows) {
    const driverKey = buildDriverKey(row.passport_id, row.venue_slug, row.driver_public_id);
    if (seen.has(driverKey)) continue;
    seen.add(driverKey);
    const position = best.length + 1;
    best.push({
      position,
      driverKey,
      driverHandle: row.driver_handle,
      passportId: row.passport_id,
      venueSlug: row.venue_slug,
      bestLapMs: row.lap_time_ms,
      pointsAwarded: pointsForPosition(
        position,
        pointsTable.length > 0 ? pointsTable : DEFAULT_POINTS_TABLE,
      ),
    });
  }

  return best;
}

function getFrozenRoundStandings(
  db: DatabaseSync,
  roundId: string,
): ComputedStandingRow[] {
  const rows = db
    .prepare(
      `SELECT * FROM inter_venue_frozen_results
       WHERE round_id = ?
       ORDER BY position ASC`,
    )
    .all(roundId) as unknown as InterVenueFrozenResultRow[];

  return rows.map((row) => ({
    position: row.position,
    driverKey: row.driver_key,
    driverHandle: row.driver_handle,
    passportId: row.passport_id,
    venueSlug: row.venue_slug,
    bestLapMs: row.best_lap_ms,
    pointsAwarded: row.points_awarded,
    frozenAt: row.frozen_at,
  }));
}

function hydrateCompetition(
  db: DatabaseSync,
  comp: InterVenueCompetitionRow,
  includeInviteCode: boolean,
) {
  const participants = db
    .prepare(
      `SELECT competition_id, venue_slug, venue_color, joined_at
       FROM inter_venue_participants
       WHERE competition_id = ?
       ORDER BY joined_at ASC, venue_slug ASC`,
    )
    .all(comp.id) as unknown as InterVenueParticipantRow[];

  const participantSlugs = participants.map((p) => p.venue_slug);
  const roundRows = db
    .prepare(
      `SELECT * FROM inter_venue_rounds
       WHERE competition_id = ?
       ORDER BY round_number ASC`,
    )
    .all(comp.id) as unknown as InterVenueRoundRow[];

  const rounds = roundRows.map((r) => {
    const isFrozen = r.status === "finalized";
    const standings = isFrozen
      ? getFrozenRoundStandings(db, r.id)
      : computeLiveStandings(db, comp, participantSlugs, {
          trackSlug: r.track_slug,
          carSlug: r.car_slug,
          carClass: r.car_class,
          fixedSetupOnly: r.fixed_setup_only === 1,
          startsAt: r.starts_at,
          endsAt: r.ends_at,
        });

    return {
      id: r.id,
      roundNumber: r.round_number,
      name: r.name,
      trackSlug: r.track_slug,
      carSlug: r.car_slug,
      carClass: r.car_class,
      fixedSetupOnly: r.fixed_setup_only === 1,
      startsAt: r.starts_at,
      endsAt: r.ends_at,
      status: r.status,
      frozen: isFrozen,
      finalizedAt: r.finalized_at,
      standings,
    };
  });

  // Aggregate series standings from frozen snapshots + active rounds (or shared board live query)
  const standings = (() => {
    if (rounds.length === 0) {
      return computeLiveStandings(db, comp, participantSlugs, {});
    }
    const totals = new Map<
      string,
      {
        driverKey: string;
        driverHandle: string;
        passportId: string | null;
        venueSlug: string;
        totalPoints: number;
        bestLapMs: number;
        roundsCounted: number;
      }
    >();
    for (const round of rounds) {
      for (const row of round.standings) {
        const existing = totals.get(row.driverKey);
        if (existing) {
          existing.totalPoints += row.pointsAwarded;
          existing.roundsCounted += 1;
          if (row.bestLapMs < existing.bestLapMs) existing.bestLapMs = row.bestLapMs;
        } else {
          totals.set(row.driverKey, {
            driverKey: row.driverKey,
            driverHandle: row.driverHandle,
            passportId: row.passportId,
            venueSlug: row.venueSlug,
            totalPoints: row.pointsAwarded,
            bestLapMs: row.bestLapMs,
            roundsCounted: 1,
          });
        }
      }
    }
    return Array.from(totals.values())
      .sort((a, b) => {
        if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
        if (b.roundsCounted !== a.roundsCounted) return b.roundsCounted - a.roundsCounted;
        return a.bestLapMs - b.bestLapMs;
      })
      .map((row, idx) => ({ position: idx + 1, ...row }));
  })();

  return {
    id: comp.id,
    title: comp.title,
    ...(includeInviteCode ? { inviteCode: comp.invite_code } : {}),
    hostVenueSlug: comp.host_venue_slug,
    kind: comp.kind,
    sim: comp.sim,
    rules: parseRules(comp.rules_json),
    pointsTable: safeJsonArray<number>(comp.points_json),
    status: comp.status,
    createdAt: comp.created_at,
    participants: participants.map((p) => ({
      venueSlug: p.venue_slug,
      venueColor: p.venue_color,
      joinedAt: p.joined_at,
    })),
    participantCount: participants.length,
    roundCount: rounds.length,
    rounds,
    standings,
  };
}

function generateUniqueInviteCode(db: DatabaseSync): string {
  for (let i = 0; i < 16; i++) {
    const code = generateInviteCode(8);
    const exists = db
      .prepare("SELECT 1 FROM inter_venue_competitions WHERE invite_code = ?")
      .get(code);
    if (!exists) return code;
  }
  return generateInviteCode(12);
}

export function registerInterVenueRoutes(
  app: FastifyInstance,
  deps: {
    db: DatabaseSync;
    now: () => number;
  },
): void {
  const { db, now } = deps;

  app.post("/api/v1/inter-venue", async (request, reply) => {
    const body = CreateCompetitionBodySchema.parse(request.body);
    requireAdminOrApprovedVenue(request, db, now(), body.hostVenueSlug);
    assertApprovedVenueExists(db, body.hostVenueSlug);

    const nowIso = new Date(now()).toISOString();
    const compId = randomUUID();
    const pointsTable = body.pointsTable ?? [...DEFAULT_POINTS_TABLE];

    const comp = withTransaction(db, () => {
      const inviteCode = generateUniqueInviteCode(db);
      db.prepare(
        `INSERT INTO inter_venue_competitions (
          id, title, invite_code, host_venue_slug, kind, sim, rules_json, points_json, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)`,
      ).run(
        compId,
        body.title,
        inviteCode,
        body.hostVenueSlug,
        body.kind,
        body.sim,
        JSON.stringify(body.rules),
        JSON.stringify(pointsTable),
        nowIso,
      );

      db.prepare(
        `INSERT INTO inter_venue_participants (competition_id, venue_slug, venue_color, joined_at)
         VALUES (?, ?, ?, ?)`,
      ).run(compId, body.hostVenueSlug, body.hostVenueColor ?? null, nowIso);

      const insertRound = db.prepare(
        `INSERT INTO inter_venue_rounds (
          id, competition_id, round_number, name, track_slug, car_slug, car_class,
          fixed_setup_only, starts_at, ends_at, status, finalized_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', NULL)`,
      );

      body.rounds.forEach((round, index) => {
        insertRound.run(
          randomUUID(),
          compId,
          round.roundNumber ?? index + 1,
          round.name,
          round.trackSlug,
          round.carSlug ?? null,
          round.carClass ?? null,
          round.fixedSetupOnly ? 1 : 0,
          round.startsAt ?? null,
          round.endsAt ?? null,
        );
      });

      return db
        .prepare("SELECT * FROM inter_venue_competitions WHERE id = ?")
        .get(compId) as unknown as InterVenueCompetitionRow;
    });

    return reply.code(201).send({
      competition: hydrateCompetition(db, comp, true),
    });
  });

  app.post("/api/v1/inter-venue/join", async (request, reply) => {
    const body = JoinCompetitionBodySchema.parse(request.body);
    const actor = requireAdminOrApprovedVenue(request, db, now(), body.venueSlug);
    assertApprovedVenueExists(db, body.venueSlug);

    const code = body.inviteCode.trim().toUpperCase();
    const comp = db
      .prepare("SELECT * FROM inter_venue_competitions WHERE UPPER(invite_code) = ?")
      .get(code) as unknown as InterVenueCompetitionRow | undefined;

    if (!comp) {
      return reply.code(404).send({ error: "Inter-venue competition invite code not found" });
    }
    if (comp.status !== "open") {
      throw new HubError("COMPETITION_CLOSED", "Competition is closed to new venues", 409);
    }

    const nowIso = new Date(now()).toISOString();
    // ON CONFLICT DO NOTHING ensures another caller cannot overwrite/hijack an existing participant.
    db.prepare(
      `INSERT INTO inter_venue_participants (competition_id, venue_slug, venue_color, joined_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (competition_id, venue_slug) DO NOTHING`,
    ).run(comp.id, body.venueSlug, body.venueColor ?? null, nowIso);

    const includeInviteCode =
      actor.kind === "admin" || actor.venue.slug === comp.host_venue_slug;
    return {
      competition: hydrateCompetition(db, comp, includeInviteCode),
    };
  });

  app.post("/api/v1/inter-venue/:id/rounds", async (request, reply) => {
    const { id } = request.params as { id: string };
    const comp = db
      .prepare("SELECT * FROM inter_venue_competitions WHERE id = ?")
      .get(id) as unknown as InterVenueCompetitionRow | undefined;
    if (!comp) {
      return reply.code(404).send({ error: "Inter-venue competition not found" });
    }

    requireAdminOrApprovedVenue(request, db, now(), comp.host_venue_slug);

    if (comp.status !== "open") {
      throw new HubError("COMPETITION_CLOSED", "Competition is closed", 409);
    }

    const body = RoundInputSchema.parse(request.body);
    const roundId = randomUUID();
    const maxRow = db
      .prepare("SELECT COALESCE(MAX(round_number), 0) AS max_num FROM inter_venue_rounds WHERE competition_id = ?")
      .get(id) as { max_num: number };
    const roundNumber = body.roundNumber ?? Number(maxRow.max_num) + 1;

    try {
      db.prepare(
        `INSERT INTO inter_venue_rounds (
          id, competition_id, round_number, name, track_slug, car_slug, car_class,
          fixed_setup_only, starts_at, ends_at, status, finalized_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', NULL)`,
      ).run(
        roundId,
        id,
        roundNumber,
        body.name,
        body.trackSlug,
        body.carSlug ?? null,
        body.carClass ?? null,
        body.fixedSetupOnly ? 1 : 0,
        body.startsAt ?? null,
        body.endsAt ?? null,
      );
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new HubError(
          "ROUND_NUMBER_EXISTS",
          `Round number ${roundNumber} already exists in this competition`,
          409,
        );
      }
      throw err;
    }

    const hydrated = hydrateCompetition(db, comp, true);
    const round = hydrated.rounds.find((r) => r.id === roundId);
    return reply.code(201).send({ round, competition: hydrated });
  });

  app.get("/api/v1/inter-venue", async () => {
    const rows = db
      .prepare("SELECT * FROM inter_venue_competitions ORDER BY created_at DESC")
      .all() as unknown as InterVenueCompetitionRow[];
    return {
      competitions: rows.map((row) => hydrateCompetition(db, row, false)),
    };
  });

  app.get("/api/v1/inter-venue/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const comp = db
      .prepare("SELECT * FROM inter_venue_competitions WHERE id = ?")
      .get(id) as unknown as InterVenueCompetitionRow | undefined;
    if (!comp) {
      return reply.code(404).send({ error: "Inter-venue competition not found" });
    }
    const includeInviteCode = canViewInviteCode(request, db, now(), comp.host_venue_slug);
    return {
      competition: hydrateCompetition(db, comp, includeInviteCode),
    };
  });

  app.post("/api/v1/inter-venue/:id/rounds/:roundId/finalize", async (request, reply) => {
    const { id, roundId } = request.params as { id: string; roundId: string };
    const nowMs = now();
    const frozenAt = new Date(nowMs).toISOString();

    const compPreview = db
      .prepare("SELECT * FROM inter_venue_competitions WHERE id = ?")
      .get(id) as unknown as InterVenueCompetitionRow | undefined;
    if (!compPreview) {
      return reply.code(404).send({ error: "Competition or round not found" });
    }
    requireAdminOrApprovedVenue(request, db, nowMs, compPreview.host_venue_slug);

    const finalized = withTransaction(db, () => {
      const comp = db
        .prepare("SELECT * FROM inter_venue_competitions WHERE id = ?")
        .get(id) as unknown as InterVenueCompetitionRow | undefined;
      if (!comp) {
        return null;
      }

      const round = db
        .prepare("SELECT * FROM inter_venue_rounds WHERE id = ? AND competition_id = ?")
        .get(roundId, id) as unknown as InterVenueRoundRow | undefined;
      if (!round) {
        return null;
      }

      if (round.status === "finalized") {
        throw new HubError(
          "ROUND_ALREADY_FINALIZED",
          "Round is already finalized and frozen standings are immutable",
          409,
        );
      }

      const participants = db
        .prepare("SELECT venue_slug FROM inter_venue_participants WHERE competition_id = ?")
        .all(id) as Array<{ venue_slug: string }>;
      const participantSlugs = participants.map((p) => p.venue_slug);

      const standings = computeLiveStandings(db, comp, participantSlugs, {
        trackSlug: round.track_slug,
        carSlug: round.car_slug,
        carClass: round.car_class,
        fixedSetupOnly: round.fixed_setup_only === 1,
        startsAt: round.starts_at,
        endsAt: round.ends_at,
      });

      const insertFrozen = db.prepare(
        `INSERT INTO inter_venue_frozen_results (
          id, round_id, competition_id, venue_slug, driver_key, driver_handle,
          passport_id, best_lap_ms, position, points_awarded, frozen_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );

      for (const row of standings) {
        insertFrozen.run(
          randomUUID(),
          roundId,
          id,
          row.venueSlug,
          row.driverKey,
          row.driverHandle,
          row.passportId,
          row.bestLapMs,
          row.position,
          row.pointsAwarded,
          frozenAt,
        );
      }

      db.prepare(
        "UPDATE inter_venue_rounds SET status = 'finalized', finalized_at = ? WHERE id = ?",
      ).run(frozenAt, roundId);

      const results = getFrozenRoundStandings(db, roundId);
      const updatedRound = db
        .prepare("SELECT * FROM inter_venue_rounds WHERE id = ?")
        .get(roundId) as unknown as InterVenueRoundRow;

      return {
        frozenAt,
        round: {
          id: updatedRound.id,
          roundNumber: updatedRound.round_number,
          name: updatedRound.name,
          trackSlug: updatedRound.track_slug,
          carSlug: updatedRound.car_slug,
          carClass: updatedRound.car_class,
          fixedSetupOnly: updatedRound.fixed_setup_only === 1,
          status: updatedRound.status,
          frozen: true,
          finalizedAt: updatedRound.finalized_at,
        },
        results,
      };
    });

    if (!finalized) {
      return reply.code(404).send({ error: "Competition or round not found" });
    }

    return finalized;
  });
}
