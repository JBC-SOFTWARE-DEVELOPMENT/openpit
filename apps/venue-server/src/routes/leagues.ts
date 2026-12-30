/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { LeagueFormat, SimId } from "@openpit/protocol";
import { isStaffAuth, requireRead, requireStaff } from "../auth/plugin.js";
import type { LeagueService } from "../services/competitions.js";

const CreateLeagueBodySchema = z.object({
  name: z.string().trim().min(1).max(120),
  sim: SimId,
  format: LeagueFormat,
  points: z.array(z.number().int().nonnegative()).min(1).optional(),
  rules: z.record(z.unknown()).optional(),
  status: z.string().trim().min(1).max(40).optional(),
});

const UpdateLeagueBodySchema = CreateLeagueBodySchema.partial();

const RegisterEntryBodySchema = z.object({
  driverId: z.string().min(1),
  carSlug: z.string().trim().min(1).nullable().optional(),
  checkedIn: z.boolean().optional(),
  seedOrder: z.number().int().positive().nullable().optional(),
});

const UpdateEntryBodySchema = z.object({
  carSlug: z.string().trim().min(1).nullable().optional(),
  checkedIn: z.boolean().optional(),
  heatNumber: z.number().int().positive().nullable().optional(),
  seedOrder: z.number().int().positive().nullable().optional(),
});

const SplitHeatsBodySchema = z.object({
  availableRigCount: z.number().int().positive().optional(),
});

const CreateRoundBodySchema = z.object({
  roundNumber: z.number().int().positive(),
  name: z.string().trim().min(1).max(120),
  trackSlug: z.string().trim().min(1).max(120),
  carSlug: z.string().trim().min(1).max(120).nullable().optional(),
});

const RecordResultBodySchema = z.object({
  driverId: z.string().min(1),
  position: z.number().int().positive(),
  bestLapMs: z.number().int().positive().nullable().optional(),
  totalTimeMs: z.number().int().positive().nullable().optional(),
  penaltySeconds: z.number().finite().min(0).max(3600).default(0),
  disqualified: z.boolean().default(false),
  stageLabel: z.string().trim().min(1).max(40).nullable().optional(),
});

const UpdateResultPenaltyBodySchema = z.object({
  position: z.number().int().positive().optional(),
  bestLapMs: z.number().int().positive().nullable().optional(),
  totalTimeMs: z.number().int().positive().nullable().optional(),
  penaltySeconds: z.number().finite().min(0).max(3600).optional(),
  disqualified: z.boolean().optional(),
  stageLabel: z.string().trim().min(1).max(40).nullable().optional(),
});

export function registerLeagueRoutes(
  app: FastifyInstance,
  deps: { leagues: LeagueService },
): void {
  const { leagues } = deps;

  // Public standings (zero PII, strips internal driverId)
  app.get("/api/v1/public/leagues/:id", async (request) => {
    const { id } = request.params as { id: string };
    return leagues.getPublicStandings(id);
  });

  app.get("/api/v1/leagues", { preHandler: requireRead }, async (request) => {
    const query = (request.query ?? {}) as Record<string, unknown>;
    const status = typeof query.status === "string" && query.status.trim() ? query.status.trim() : undefined;
    return { leagues: leagues.listLeagues(status) };
  });

  app.get("/api/v1/leagues/:id", { preHandler: requireRead }, async (request) => {
    const { id } = request.params as { id: string };
    if (!isStaffAuth(request.auth)) {
      return leagues.getPublicStandings(id);
    }
    return leagues.getLeague(id);
  });

  app.post("/api/v1/leagues", { preHandler: requireStaff }, async (request, reply) => {
    const body = CreateLeagueBodySchema.parse(request.body);
    const league = leagues.createLeague(body);
    return reply.code(201).send({ league });
  });

  app.patch("/api/v1/leagues/:id", { preHandler: requireStaff }, async (request) => {
    const { id } = request.params as { id: string };
    const body = UpdateLeagueBodySchema.parse(request.body);
    return { league: leagues.updateLeague(id, body) };
  });

  app.delete("/api/v1/leagues/:id", { preHandler: requireStaff }, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!leagues.deleteLeague(id)) {
      return reply.code(404).send({ error: "League not found" });
    }
    return { ok: true };
  });

  app.post(
    "/api/v1/leagues/:id/entries",
    { preHandler: requireStaff },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = RegisterEntryBodySchema.parse(request.body);
      const entry = leagues.registerDriver(id, body);
      return reply.code(201).send({ entry });
    },
  );

  app.patch(
    "/api/v1/leagues/:id/entries/:entryId",
    { preHandler: requireStaff },
    async (request) => {
      const { id, entryId } = request.params as { id: string; entryId: string };
      const body = UpdateEntryBodySchema.parse(request.body);
      return { entry: leagues.updateEntry(entryId, body, id) };
    },
  );

  app.delete(
    "/api/v1/leagues/:id/entries/:entryId",
    { preHandler: requireStaff },
    async (request, reply) => {
      const { id, entryId } = request.params as { id: string; entryId: string };
      if (!leagues.removeEntry(entryId, id)) {
        return reply.code(404).send({ error: "League entry not found" });
      }
      return { ok: true };
    },
  );

  app.post(
    "/api/v1/leagues/:id/split-heats",
    { preHandler: requireStaff },
    async (request) => {
      const { id } = request.params as { id: string };
      const body = SplitHeatsBodySchema.parse(request.body ?? {});
      return leagues.splitHeats(id, body.availableRigCount);
    },
  );

  app.post(
    "/api/v1/leagues/:id/rounds",
    { preHandler: requireStaff },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = CreateRoundBodySchema.parse(request.body);
      const round = leagues.createRound(id, body);
      return reply.code(201).send({ round });
    },
  );

  app.post(
    "/api/v1/leagues/:id/rounds/:roundId/advance",
    { preHandler: requireStaff },
    async (request) => {
      const { id, roundId } = request.params as { id: string; roundId: string };
      return { round: leagues.advanceRoundStage(roundId, id) };
    },
  );

  app.post(
    "/api/v1/leagues/:id/rounds/:roundId/results",
    { preHandler: requireStaff },
    async (request) => {
      const { id, roundId } = request.params as { id: string; roundId: string };
      const body = RecordResultBodySchema.parse(request.body);
      return leagues.recordResult(roundId, body, id);
    },
  );

  app.patch(
    "/api/v1/leagues/:id/rounds/:roundId/results/:driverId",
    { preHandler: requireStaff },
    async (request) => {
      const { id, roundId, driverId } = request.params as {
        id: string;
        roundId: string;
        driverId: string;
      };
      const body = UpdateResultPenaltyBodySchema.parse(request.body);
      return leagues.updateResultPenalty(roundId, driverId, body, id);
    },
  );

  app.get("/api/v1/leagues/:id/standings", { preHandler: requireRead }, async (request) => {
    const { id } = request.params as { id: string };
    if (!isStaffAuth(request.auth)) {
      return { standings: leagues.getPublicStandings(id).standings };
    }
    return { standings: leagues.getLeague(id).standings };
  });
}
