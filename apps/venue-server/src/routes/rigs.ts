/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { RigLauncherPolicy, SessionMode, SimId, TrafficConfigSchema } from "@openpit/protocol";
import { generateToken, hashToken } from "../auth/crypto.js";
import {
  isStaffAuth,
  requireAdmin,
  requireRead,
  requireReadOrRig,
  requireRigOrStaff,
  requireStaff,
} from "../auth/plugin.js";
import { toAdminRigResponse, toRigDto } from "../dto.js";
import { AppError } from "../errors.js";
import type { RigCoordinator } from "../services/rig-coordinator.js";
import type { VenueServerRepos } from "../types.js";
import type { WsHub } from "../ws/hub.js";

const CreateRigBodySchema = z.object({
  id: z.string().trim().min(1).max(64).optional(),
  name: z.string().trim().min(1).max(100),
  zone: z.string().trim().min(1).max(64).default("main"),
  sortOrder: z.number().int().min(0).default(0),
  launcherPolicyOverride: RigLauncherPolicy.nullable().optional(),
});

const UpdateRigBodySchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  zone: z.string().trim().min(1).max(64).optional(),
  sortOrder: z.number().int().min(0).optional(),
  launcherPolicyOverride: RigLauncherPolicy.nullable().optional(),
});

const RigMessageBodySchema = z.object({
  text: z.string().min(1).max(500),
  level: z.enum(["info", "warning", "alert"]).default("info"),
  durationMs: z.number().int().positive().max(60_000).default(5000),
});

const ExtendBodySchema = z.object({
  addSeconds: z.number().int().positive().max(86_400),
});

const PauseBodySchema = z.object({
  reason: z.string().max(200).optional(),
});

const EndBodySchema = z.object({
  reason: z.string().max(200).default("ended"),
  showScoreCard: z.boolean().default(true),
});

const DemoStartBodySchema = z.object({
  rigIds: z.array(z.string().min(1)),
  sim: SimId,
  trackSlug: z.string().min(1),
  carSlug: z.string().min(1),
});

const DemoStopBodySchema = z.object({
  rigIds: z.array(z.string().min(1)),
});

const WalkupLaunchBodySchema = z.object({
  mode: SessionMode.optional(),
  sim: SimId.optional(),
  trackSlug: z.string().min(1).optional(),
  carSlug: z.string().min(1).optional(),
  durationMinutes: z.number().int().positive().max(480).optional(),
  startClockWhenReady: z.boolean().optional(),
  presetId: z.string().min(1).nullable().optional(),
  driverId: z.string().min(1).nullable().optional(),
  fixedSetup: z.boolean().optional(),
  assistsAllowed: z.boolean().optional(),
  trafficConfig: TrafficConfigSchema.nullable().optional(),
});

const UpdateSettingsBodySchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  slug: z.string().trim().min(1).max(120).optional(),
  logoUrl: z.string().nullable().optional(),
  primaryColor: z.string().nullable().optional(),
  accentColor: z.string().nullable().optional(),
  theme: z.string().min(1).max(40).optional(),
  rigLauncherPolicy: RigLauncherPolicy.optional(),
  mcpApprovalMode: z.enum(["out_of_band", "in_band"]).optional(),
  idleHeadline: z.string().nullable().optional(),
  idlePrompt: z.string().nullable().optional(),
  idleVideoUrl: z.string().nullable().optional(),
  timezone: z.string().min(1).max(64).optional(),
});

export function registerRigRoutes(
  app: FastifyInstance,
  deps: {
    repos: Pick<VenueServerRepos, "venue" | "rigs">;
    coordinator: RigCoordinator;
    wsHub: WsHub;
    now: () => number;
  },
): void {
  const { repos, coordinator, wsHub, now } = deps;

  function serializeRig(rigId: string, staffView: boolean) {
    const rig = repos.rigs.getRigById(rigId);
    if (!rig) return null;
    const launcherPolicy = coordinator.getRigPolicy(rig.id);
    const driverPublicId = coordinator.getDriverPublicId(rig.activeDriverId);
    const meta = coordinator.getRuntimeMeta(rig.id);
    return staffView
      ? toAdminRigResponse(rig, { launcherPolicy, driverPublicId, meta })
      : toRigDto(rig, { launcherPolicy, driverPublicId, meta, includeStaffFields: false });
  }

  app.get("/api/v1/rigs", { preHandler: requireRead }, async (request) => {
    const query = request.query as Record<string, unknown> | undefined;
    const zone = typeof query?.zone === "string" && query.zone.trim() ? query.zone.trim() : undefined;
    const staffView = isStaffAuth(request.auth);
    const rigs = repos.rigs.listRigs(zone).map((rig) => {
      const launcherPolicy = coordinator.getRigPolicy(rig.id);
      const driverPublicId = coordinator.getDriverPublicId(rig.activeDriverId);
      const meta = coordinator.getRuntimeMeta(rig.id);
      return staffView
        ? toAdminRigResponse(rig, { launcherPolicy, driverPublicId, meta })
        : toRigDto(rig, { launcherPolicy, driverPublicId, meta, includeStaffFields: false });
    });
    return { rigs };
  });

  app.get("/api/v1/rigs/:id", { preHandler: requireReadOrRig }, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (request.auth.kind === "rig" && request.auth.rigId !== id) {
      return reply.code(403).send({ error: "Rig token may only read its own rig" });
    }
    const rig = serializeRig(id, isStaffAuth(request.auth));
    if (!rig) return reply.code(404).send({ error: "Rig not found" });
    return { rig };
  });

  app.post("/api/v1/rigs", { preHandler: requireAdmin }, async (request, reply) => {
    const body = CreateRigBodySchema.parse(request.body);
    if (body.id && repos.rigs.getRigById(body.id)) {
      throw new AppError("RIG_EXISTS", `Rig ${body.id} already exists`, 409);
    }

    const rawRigToken = `op_rig_${generateToken(24)}`;
    const record = repos.rigs.createRig({
      id: body.id,
      name: body.name,
      zone: body.zone,
      tokenHash: hashToken(rawRigToken),
      status: "offline",
      launcherPolicyOverride: body.launcherPolicyOverride ?? null,
      sortOrder: body.sortOrder,
      createdAt: new Date(now()).toISOString(),
    });

    coordinator.broadcastRigUpdated(record);
    return reply.code(201).send({
      rig: serializeRig(record.id, true),
      rigToken: rawRigToken,
    });
  });

  app.patch("/api/v1/rigs/:id", { preHandler: requireAdmin }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = UpdateRigBodySchema.parse(request.body);
    const updated = repos.rigs.updateRig(id, body);
    if (!updated) return reply.code(404).send({ error: "Rig not found" });
    coordinator.broadcastRigUpdated(updated);
    return { rig: serializeRig(id, true) };
  });

  app.post(
    "/api/v1/rigs/:id/rotate-token",
    { preHandler: requireAdmin },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const rawRigToken = `op_rig_${generateToken(24)}`;
      const updated = repos.rigs.updateRig(id, { tokenHash: hashToken(rawRigToken) });
      if (!updated) return reply.code(404).send({ error: "Rig not found" });
      wsHub.disconnectRig(id, 4401, "token_revoked");
      return {
        rig: serializeRig(id, true),
        rigToken: rawRigToken,
      };
    },
  );

  app.delete("/api/v1/rigs/:id", { preHandler: requireAdmin }, async (request, reply) => {
    const { id } = request.params as { id: string };
    let deleted = false;
    try {
      deleted = repos.rigs.deleteRig(id);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.toLowerCase().includes("foreign key")) {
        throw new AppError(
          "RIG_HAS_HISTORY",
          `Cannot delete rig ${id} because recorded laps or runs reference it`,
          409,
        );
      }
      throw err;
    }
    if (!deleted) return reply.code(404).send({ error: "Rig not found" });
    wsHub.disconnectRig(id, 4401, "rig_deleted");
    return { ok: true };
  });

  app.post("/api/v1/rigs/:id/check", { preHandler: requireStaff }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const rig = repos.rigs.getRigById(id);
    if (!rig) return reply.code(404).send({ error: "Rig not found" });
    const requestId = `chk_${randomUUID()}`;
    const sent = wsHub.sendToRig(id, { type: "rig.run_check", requestId });
    return { ok: true, requestId, sent };
  });

  app.post("/api/v1/rigs/:id/message", { preHandler: requireStaff }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const rig = repos.rigs.getRigById(id);
    if (!rig) return reply.code(404).send({ error: "Rig not found" });
    const body = RigMessageBodySchema.parse(request.body);
    const sent = wsHub.sendToRig(id, {
      type: "rig.message",
      text: body.text,
      level: body.level,
      durationMs: body.durationMs,
    });
    return { ok: true, sent };
  });

  app.post("/api/v1/rigs/:id/start-clock", { preHandler: requireStaff }, async (request) => {
    const { id } = request.params as { id: string };
    coordinator.startClock(id);
    return { rig: serializeRig(id, isStaffAuth(request.auth)) };
  });

  app.post("/api/v1/rigs/:id/pause", { preHandler: requireStaff }, async (request) => {
    const { id } = request.params as { id: string };
    const body = PauseBodySchema.parse(request.body ?? {});
    coordinator.pauseRig(id, body.reason);
    return { rig: serializeRig(id, isStaffAuth(request.auth)) };
  });

  app.post("/api/v1/rigs/:id/resume", { preHandler: requireStaff }, async (request) => {
    const { id } = request.params as { id: string };
    coordinator.resumeRig(id);
    return { rig: serializeRig(id, isStaffAuth(request.auth)) };
  });

  app.post("/api/v1/rigs/:id/extend", { preHandler: requireStaff }, async (request) => {
    const { id } = request.params as { id: string };
    const body = ExtendBodySchema.parse(request.body);
    coordinator.extendSession(id, body.addSeconds);
    return { rig: serializeRig(id, isStaffAuth(request.auth)) };
  });

  app.post("/api/v1/rigs/:id/end", { preHandler: requireStaff }, async (request) => {
    const { id } = request.params as { id: string };
    const body = EndBodySchema.parse(request.body ?? {});
    const result = coordinator.endSession(id, body.reason, body.showScoreCard);
    return { rig: serializeRig(id, isStaffAuth(request.auth)), session: result.session };
  });

  app.post("/api/v1/rigs/demo/start", { preHandler: requireStaff }, async (request) => {
    const body = DemoStartBodySchema.parse(request.body);
    const staffView = isStaffAuth(request.auth);
    const updated = coordinator.startDemoMode(
      body.rigIds,
      body.sim,
      body.trackSlug,
      body.carSlug,
    );
    return { rigs: updated.map((r) => serializeRig(r.id, staffView)) };
  });

  app.post("/api/v1/rigs/demo/stop", { preHandler: requireStaff }, async (request) => {
    const body = DemoStopBodySchema.parse(request.body);
    const staffView = isStaffAuth(request.auth);
    const updated = coordinator.stopDemoMode(body.rigIds);
    return { rigs: updated.map((r) => serializeRig(r.id, staffView)) };
  });

  app.get("/api/v1/rigs/:id/policy", { preHandler: requireReadOrRig }, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (request.auth.kind === "rig" && request.auth.rigId !== id) {
      return reply.code(403).send({ error: "Rig token may only read its own policy" });
    }
    const rig = repos.rigs.getRigById(id);
    if (!rig) return reply.code(404).send({ error: "Rig not found" });
    const venueDefault = repos.venue.getSettings().rigLauncherPolicy;
    return {
      rigId: rig.id,
      launcherPolicy: rig.launcherPolicyOverride ?? venueDefault,
      override: rig.launcherPolicyOverride,
      venueDefault,
    };
  });

  app.post(
    "/api/v1/rigs/:id/walkup-launch",
    { preHandler: requireRigOrStaff },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      if (request.auth.kind === "rig" && request.auth.rigId !== id) {
        return reply.code(403).send({ error: "Rig token may only launch its own rig" });
      }
      const body = WalkupLaunchBodySchema.parse(request.body ?? {});
      if (request.auth.kind === "rig" && body.driverId !== undefined && body.driverId !== null) {
        throw new AppError(
          "POLICY_DENIED",
          "Rig tokens may not assign an internal driverId",
          403,
        );
      }

      const preset = body.presetId ? repos.rigs.getLaunchPresetById(body.presetId) : null;
      if (body.presetId && !preset) {
        throw new AppError("PRESET_NOT_FOUND", `Preset ${body.presetId} not found`, 404);
      }

      const sim = body.sim ?? preset?.sim;
      const trackSlug = body.trackSlug ?? preset?.trackSlug;
      const carSlug = body.carSlug ?? preset?.carSlug;
      const mode = body.mode ?? preset?.mode;
      const durationMinutes = body.durationMinutes ?? preset?.durationMinutes;

      if (!sim || !trackSlug || !carSlug || !mode || !durationMinutes) {
        throw new AppError(
          "MISSING_LAUNCH_FIELDS",
          "Provide a valid presetId or sim, trackSlug, carSlug, mode, and durationMinutes",
          400,
        );
      }

      const result = coordinator.launchSession({
        mode,
        sim,
        trackSlug,
        carSlug,
        durationMinutes,
        presetId: body.presetId ?? null,
        startClockWhenReady: body.startClockWhenReady,
        fixedSetup: body.fixedSetup,
        assistsAllowed: body.assistsAllowed,
        trafficConfig: body.trafficConfig,
        source: "walkup",
        rigAssignments: [
          {
            rigId: id,
            driverId: request.auth.kind === "rig" ? null : (body.driverId ?? null),
            carSlug,
          },
        ],
      });

      return reply.code(201).send({
        session: result.session,
        rig: serializeRig(id, isStaffAuth(request.auth)),
        autoStartDeadlineAt: result.autoStartDeadlineAt,
      });
    },
  );

  app.get("/api/v1/settings", { preHandler: requireRead }, async () => {
    return { settings: repos.venue.getSettings() };
  });

  app.patch("/api/v1/settings", { preHandler: requireAdmin }, async (request) => {
    const body = UpdateSettingsBodySchema.parse(request.body);
    const updated = repos.venue.updateSettings(body);
    if (body.rigLauncherPolicy !== undefined) {
      coordinator.setVenuePolicy(body.rigLauncherPolicy);
    }
    return { settings: updated };
  });
}
