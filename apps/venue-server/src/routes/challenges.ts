/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { SimId } from "@openpit/protocol";
import { isStaffAuth, requireRead, requireStaff } from "../auth/plugin.js";
import type { ChallengeService } from "../services/competitions.js";
import type { RigCoordinator } from "../services/rig-coordinator.js";

const CreateChallengeBodySchema = z.object({
  title: z.string().trim().min(1).max(120),
  sim: SimId,
  trackSlug: z.string().trim().min(1).max(120),
  carSlug: z.string().trim().min(1).max(120),
  carClass: z.string().trim().min(1).max(64).nullable().optional(),
  startsAt: z.string().min(1),
  endsAt: z.string().min(1),
  accessScope: z.enum(["venue", "remote", "both"]).optional(),
  conditions: z.record(z.unknown()).optional(),
  rules: z.record(z.unknown()).optional(),
  prizesText: z.string().max(1000).nullable().optional(),
});

const UpdateChallengeBodySchema = CreateChallengeBodySchema.partial().extend({
  status: z.enum(["draft", "active", "closed"]).optional(),
});

const SendRigsBodySchema = z.object({
  rigIds: z.array(z.string().min(1)).min(1),
  durationMinutes: z.number().int().positive().max(240).optional(),
  driverIds: z.record(z.string().nullable().optional()).optional(),
});

export function registerChallengeRoutes(
  app: FastifyInstance,
  deps: { challenges: ChallengeService; coordinator: RigCoordinator },
): void {
  const { challenges, coordinator } = deps;

  app.get("/api/v1/public/challenges", async () => {
    const list = challenges
      .listChallenges()
      .filter((c) => c.status === "active" || c.status === "draft");
    return { challenges: list };
  });

  app.get("/api/v1/challenges", { preHandler: requireRead }, async (request) => {
    const query = (request.query ?? {}) as Record<string, unknown>;
    const rawStatus = query.status;
    const status =
      rawStatus === "draft" || rawStatus === "active" || rawStatus === "closed"
        ? rawStatus
        : undefined;
    return { challenges: challenges.listChallenges(status) };
  });

  app.get("/api/v1/challenges/:id", { preHandler: requireRead }, async (request) => {
    const { id } = request.params as { id: string };
    return { challenge: challenges.getChallenge(id) };
  });

  app.post("/api/v1/challenges", { preHandler: requireStaff }, async (request, reply) => {
    const body = CreateChallengeBodySchema.parse(request.body);
    const challenge = challenges.createChallenge(body);
    return reply.code(201).send({ challenge });
  });

  app.patch("/api/v1/challenges/:id", { preHandler: requireStaff }, async (request) => {
    const { id } = request.params as { id: string };
    const body = UpdateChallengeBodySchema.parse(request.body);
    return { challenge: challenges.updateChallenge(id, body) };
  });

  app.delete("/api/v1/challenges/:id", { preHandler: requireStaff }, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!challenges.deleteChallenge(id)) {
      return reply.code(404).send({ error: "Challenge not found" });
    }
    return { ok: true };
  });

  app.post("/api/v1/challenges/tick", { preHandler: requireStaff }, async () => {
    return challenges.tickSchedule();
  });

  app.post(
    "/api/v1/challenges/:id/send-rigs",
    { preHandler: requireStaff },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = SendRigsBodySchema.parse(request.body);
      const staffView = isStaffAuth(request.auth);
      const result = challenges.sendRigsIn(id, body.rigIds, {
        durationMinutes: body.durationMinutes,
        driverIds: body.driverIds,
      });
      return reply.code(201).send({
        challenge: result.challenge,
        session: result.session,
        rigs: result.rigs.map((r) => coordinator.toRigDto(r, staffView)),
      });
    },
  );
}
