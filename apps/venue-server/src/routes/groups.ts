/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { SimId, TrafficConfigSchema } from "@openpit/protocol";
import { isStaffAuth, requireRead, requireRigOrStaff, requireStaff } from "../auth/plugin.js";
import { redactJoinUri } from "../dto.js";
import { AppError } from "../errors.js";
import type { GroupSessionService } from "../services/competitions.js";
import type { RigCoordinator } from "../services/rig-coordinator.js";

const HostGroupBodySchema = z.object({
  title: z.string().trim().min(1).max(120).nullable().optional(),
  mode: z.enum(["race_group", "traffic"]).default("race_group"),
  sim: SimId,
  trackSlug: z.string().trim().min(1).max(120),
  carSlug: z.string().trim().min(1).max(120),
  durationMinutes: z.number().int().positive().max(480),
  rigIds: z.array(z.string().min(1)).min(1),
  driverIds: z.record(z.string().nullable().optional()).optional(),
  zone: z.string().min(1).max(64).optional(),
  startClockWhenReady: z.boolean().optional(),
  fixedSetup: z.boolean().optional(),
  assistsAllowed: z.boolean().optional(),
  trafficConfig: TrafficConfigSchema.nullable().optional(),
  serverMode: z.enum(["external", "local"]).default("external"),
  serverHost: z.string().trim().min(1).optional(),
  httpPort: z.number().int().min(1).max(65535).optional(),
  password: z.string().optional(),
  selfHosted: z.boolean().optional(),
});

const JoinGroupBodySchema = z.object({
  rigId: z.string().min(1),
  driverId: z.string().min(1).nullable().optional(),
  carSlug: z.string().min(1).optional(),
});

const RejoinGroupBodySchema = z.object({
  rigId: z.string().min(1),
});

const RemoteJoinBodySchema = z.object({
  enabled: z.boolean(),
  remoteSeats: z.number().int().min(0).max(64).optional(),
  serverHost: z.string().trim().min(1).optional(),
  httpPort: z.number().int().min(1).max(65535).optional(),
  password: z.string().optional(),
});

const BundleBodySchema = z.object({
  serverHost: z.string().trim().min(1).optional(),
  httpPort: z.number().int().min(1).max(65535).optional(),
  udpPort: z.number().int().min(1).max(65535).optional(),
  password: z.string().optional(),
});

export function registerGroupRoutes(
  app: FastifyInstance,
  deps: { groups: GroupSessionService; coordinator: RigCoordinator },
): void {
  const { groups, coordinator } = deps;

  function serializeSession<T extends { joinUri: string | null }>(session: T, staffView: boolean): T {
    return staffView ? session : { ...session, joinUri: redactJoinUri(session.joinUri) };
  }

  // Public remote-joinable group lobbies (passwords redacted, zero PII)
  app.get("/api/v1/public/groups", async () => {
    return { groups: groups.listPublicRemoteGroups() };
  });

  app.get("/api/v1/groups", { preHandler: requireRead }, async (request) => {
    const staffView = isStaffAuth(request.auth);
    return {
      groups: groups.listGroups().map((g) => serializeSession(g, staffView)),
    };
  });

  app.get("/api/v1/groups/:id", { preHandler: requireRead }, async (request) => {
    const { id } = request.params as { id: string };
    const staffView = isStaffAuth(request.auth);
    const { session, rigs } = groups.getGroup(id);
    return {
      session: serializeSession(session, staffView),
      rigs: staffView ? rigs : rigs.map(({ driverId: _driverId, ...rest }) => rest),
    };
  });

  app.post("/api/v1/groups", { preHandler: requireRigOrStaff }, async (request, reply) => {
    const body = HostGroupBodySchema.parse(request.body);
    const isRig = request.auth.kind === "rig";
    if (isRig) {
      if (body.rigIds.some((rigId) => rigId !== request.auth.rigId)) {
        throw new AppError(
          "POLICY_DENIED",
          "Rig tokens may only self-host a lobby for their own rig",
          403,
        );
      }
      if (body.serverMode === "local") {
        throw new AppError("POLICY_DENIED", "Rig tokens cannot start local servers", 403);
      }
      if (
        body.driverIds &&
        Object.values(body.driverIds).some((v) => v !== undefined && v !== null && v !== "")
      ) {
        throw new AppError(
          "POLICY_DENIED",
          "Rig tokens may not assign internal driverIds",
          403,
        );
      }
    }

    const staffView = isStaffAuth(request.auth);
    const result = groups.hostGroup(body, {
      source: isRig ? "walkup" : "staff",
      isAdmin: request.auth.kind === "admin",
    });

    return reply.code(201).send({
      session: serializeSession(result.session, staffView || isRig),
      rigs: result.rigs.map((r) => coordinator.toRigDto(r, staffView)),
      ...(result.serverBundle ? { serverBundle: result.serverBundle } : {}),
      ...(result.localServer ? { localServer: result.localServer } : {}),
    });
  });

  app.post("/api/v1/groups/:id/join", { preHandler: requireRigOrStaff }, async (request) => {
    const { id } = request.params as { id: string };
    const body = JoinGroupBodySchema.parse(request.body);
    const isRig = request.auth.kind === "rig";
    if (isRig && body.rigId !== request.auth.rigId) {
      throw new AppError("POLICY_DENIED", "Rig token may only join its own rig", 403);
    }
    if (isRig && body.driverId !== undefined && body.driverId !== null) {
      throw new AppError(
        "POLICY_DENIED",
        "Rig tokens may not assign an internal driverId",
        403,
      );
    }
    const staffView = isStaffAuth(request.auth);
    const result = groups.joinGroup(id, body, isRig ? "walkup" : "staff");
    return {
      session: serializeSession(result.session, staffView || isRig),
      rig: coordinator.toRigDto(result.rig, staffView),
    };
  });

  app.post("/api/v1/groups/:id/rejoin", { preHandler: requireRigOrStaff }, async (request) => {
    const { id } = request.params as { id: string };
    const body = RejoinGroupBodySchema.parse(request.body);
    const isRig = request.auth.kind === "rig";
    if (isRig && body.rigId !== request.auth.rigId) {
      throw new AppError("POLICY_DENIED", "Rig token may only rejoin its own rig", 403);
    }
    const staffView = isStaffAuth(request.auth);
    const result = groups.rejoinRig(body.rigId, id, isRig ? "walkup" : "staff");
    return {
      session: serializeSession(result.session, staffView || isRig),
      rig: coordinator.toRigDto(result.rig, staffView),
    };
  });

  app.post("/api/v1/groups/:id/remote-join", { preHandler: requireStaff }, async (request) => {
    const { id } = request.params as { id: string };
    const body = RemoteJoinBodySchema.parse(request.body);
    const session = groups.makePublicRemoteJoin(id, body);
    return { session: serializeSession(session, isStaffAuth(request.auth)) };
  });

  app.post("/api/v1/groups/:id/bundle", { preHandler: requireStaff }, async (request) => {
    const { id } = request.params as { id: string };
    const body = BundleBodySchema.parse(request.body ?? {});
    return groups.generateBundle(id, body);
  });
}
