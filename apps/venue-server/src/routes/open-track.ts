/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { SimId } from "@openpit/protocol";
import { requireStaff } from "../auth/plugin.js";
import type { OpenTrackService } from "../services/open-track.js";

const CreateOpenTrackBodySchema = z.object({
  name: z.string().trim().min(1).max(120),
  mode: z.enum(["laps", "traffic"]),
  sim: SimId,
  trackSlug: z.string().trim().min(1).max(120),
  carSlug: z.string().trim().min(1).max(120),
  rigIds: z.array(z.string().min(1)).min(1),
  minutesPerGuest: z.number().int().positive().max(240),
  setupGapSeconds: z.number().int().min(0).max(3600).default(0),
  autoAdvance: z.boolean().default(true),
  lives: z.number().int().min(1).max(9).nullable().optional(),
  status: z.enum(["draft", "active"]).optional(),
});

const AddGuestBodySchema = z.object({
  guestName: z.string().trim().min(1).max(120),
});

const ImportGuestsBodySchema = z.object({
  csv: z.string().max(200_000),
});

const ReorderGuestsBodySchema = z.object({
  guestIds: z.array(z.string().min(1)),
});

const AssignNextBodySchema = z.object({
  rigId: z.string().min(1),
});

const StartGuestBodySchema = z.object({
  rigId: z.string().min(1).optional(),
});

const MoveGuestRigBodySchema = z.object({
  targetRigId: z.string().min(1),
});

const AddTimeBodySchema = z.object({
  addSeconds: z.number().int().positive().max(86_400),
});

export function registerOpenTrackRoutes(
  app: FastifyInstance,
  deps: { openTrack: OpenTrackService },
): void {
  const { openTrack } = deps;

  // Public TV snapshot (zero PII, no internal driverId)
  app.get("/api/v1/public/open-track/:id", async (request) => {
    const { id } = request.params as { id: string };
    return openTrack.getPublicEventView(id);
  });

  // Staff-authenticated management endpoints
  app.get("/api/v1/open-track", { preHandler: requireStaff }, async (request) => {
    const query = (request.query ?? {}) as Record<string, unknown>;
    const status = typeof query.status === "string" && query.status.trim() ? query.status.trim() : undefined;
    return { events: openTrack.listEvents(status) };
  });

  app.post("/api/v1/open-track", { preHandler: requireStaff }, async (request, reply) => {
    const body = CreateOpenTrackBodySchema.parse(request.body);
    const event = openTrack.createEvent(body);
    return reply.code(201).send({ event });
  });

  app.get("/api/v1/open-track/:id", { preHandler: requireStaff }, async (request) => {
    const { id } = request.params as { id: string };
    return openTrack.getEvent(id);
  });

  app.post(
    "/api/v1/open-track/:id/guests",
    { preHandler: requireStaff },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = AddGuestBodySchema.parse(request.body);
      const guest = openTrack.addGuest(id, body.guestName);
      return reply.code(201).send({ guest });
    },
  );

  app.post(
    "/api/v1/open-track/:id/guests/import",
    { preHandler: requireStaff },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = ImportGuestsBodySchema.parse(request.body);
      const guests = openTrack.importGuestsCsv(id, body.csv);
      return reply.code(201).send({ guests, importedCount: guests.length });
    },
  );

  app.post(
    "/api/v1/open-track/:id/guests/reorder",
    { preHandler: requireStaff },
    async (request) => {
      const { id } = request.params as { id: string };
      const body = ReorderGuestsBodySchema.parse(request.body);
      const guests = openTrack.reorderGuests(id, body.guestIds);
      return { guests };
    },
  );

  app.post(
    "/api/v1/open-track/:id/assign-next",
    { preHandler: requireStaff },
    async (request) => {
      const { id } = request.params as { id: string };
      const body = AssignNextBodySchema.parse(request.body);
      return openTrack.assignNextGuest(body.rigId, id);
    },
  );

  app.post(
    "/api/v1/open-track/:id/guests/:guestId/start",
    { preHandler: requireStaff },
    async (request) => {
      const { id, guestId } = request.params as { id: string; guestId: string };
      const body = StartGuestBodySchema.parse(request.body ?? {});
      return openTrack.startGuest(guestId, body.rigId, id);
    },
  );

  app.post(
    "/api/v1/open-track/:id/guests/:guestId/move-rig",
    { preHandler: requireStaff },
    async (request) => {
      const { id, guestId } = request.params as { id: string; guestId: string };
      const body = MoveGuestRigBodySchema.parse(request.body);
      return openTrack.moveGuestRig(guestId, body.targetRigId, id);
    },
  );

  app.post(
    "/api/v1/open-track/:id/guests/:guestId/send-again",
    { preHandler: requireStaff },
    async (request) => {
      const { id, guestId } = request.params as { id: string; guestId: string };
      const guest = openTrack.sendAgain(guestId, id);
      return { guest };
    },
  );

  app.post(
    "/api/v1/open-track/:id/rigs/:rigId/add-time",
    { preHandler: requireStaff },
    async (request) => {
      const { id, rigId } = request.params as { id: string; rigId: string };
      const body = AddTimeBodySchema.parse(request.body);
      return openTrack.addTime(rigId, body.addSeconds, id);
    },
  );

  app.post(
    "/api/v1/open-track/:id/rigs/:rigId/pause",
    { preHandler: requireStaff },
    async (request) => {
      const { id, rigId } = request.params as { id: string; rigId: string };
      return openTrack.pauseRig(rigId, id);
    },
  );

  app.post(
    "/api/v1/open-track/:id/rigs/:rigId/resume",
    { preHandler: requireStaff },
    async (request) => {
      const { id, rigId } = request.params as { id: string; rigId: string };
      return openTrack.resumeRig(rigId, id);
    },
  );
}
