/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { LapFilter, LapRecord, UpdateLapInput } from "@openpit/database";
import { SimId } from "@openpit/protocol";
import { isStaffAuth, requireRead, requireStaff } from "../auth/plugin.js";
import { AppError } from "../errors.js";
import {
  broadcastLeaderboardInvalidation,
  clampPagination,
} from "../services/leaderboard-events.js";
import type { OpenTrackService } from "../services/open-track.js";
import type { VenueServerHooks, VenueServerRepos } from "../types.js";
import type { WsHub } from "../ws/hub.js";

const UpdateLapBodySchema = z.object({
  driverId: z.string().min(1).nullable().optional(),
  trackSlug: z.string().trim().min(1).max(120).optional(),
  carSlug: z.string().trim().min(1).max(120).optional(),
  carClass: z.string().trim().min(1).max(64).nullable().optional(),
  lapTimeMs: z.number().int().positive().optional(),
  sectorTimesMs: z.array(z.number().int().positive()).optional(),
  isValid: z.boolean().optional(),
  invalidReason: z.string().max(240).nullable().optional(),
  verifiedContent: z.boolean().optional(),
  fixedSetup: z.boolean().optional(),
  assistsUsed: z.array(z.string()).optional(),
  isEventGuest: z.boolean().optional(),
});

const BulkUpdateLapsBodySchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(200),
  action: z.enum(["invalidate", "restore", "update"]).default("update"),
  driverId: z.string().min(1).nullable().optional(),
  trackSlug: z.string().trim().min(1).max(120).optional(),
  carSlug: z.string().trim().min(1).max(120).optional(),
  carClass: z.string().trim().min(1).max(64).nullable().optional(),
  isValid: z.boolean().optional(),
  invalidReason: z.string().max(240).nullable().optional(),
  verifiedContent: z.boolean().optional(),
  fixedSetup: z.boolean().optional(),
  isEventGuest: z.boolean().optional(),
});

function parseLapFilter(query: Record<string, unknown> | undefined): LapFilter {
  const filter: LapFilter = {};
  if (!query) return filter;

  if (typeof query.sessionId === "string" && query.sessionId.trim()) {
    filter.sessionId = query.sessionId.trim();
  }
  if (typeof query.rigId === "string" && query.rigId.trim()) {
    filter.rigId = query.rigId.trim();
  }
  if (typeof query.driverId === "string" && query.driverId.trim()) {
    filter.driverId = query.driverId.trim();
  }
  if (typeof query.sim === "string") {
    const parsedSim = SimId.safeParse(query.sim);
    if (parsedSim.success) filter.sim = parsedSim.data;
  }
  if (typeof query.trackSlug === "string" && query.trackSlug.trim()) {
    filter.trackSlug = query.trackSlug.trim();
  }
  if (typeof query.carSlug === "string" && query.carSlug.trim()) {
    filter.carSlug = query.carSlug.trim();
  }
  if (typeof query.carClass === "string" && query.carClass.trim()) {
    filter.carClass = query.carClass.trim();
  }
  if (query.isValid === "true" || query.isValid === true) {
    filter.isValid = true;
  } else if (query.isValid === "false" || query.isValid === false) {
    filter.isValid = false;
  }
  if (typeof query.from === "string" && query.from.trim()) {
    filter.from = query.from.trim();
  }
  if (typeof query.to === "string" && query.to.trim()) {
    filter.to = query.to.trim();
  }
  return filter;
}

export function registerLapRoutes(
  app: FastifyInstance,
  deps: {
    repos: Pick<VenueServerRepos, "laps" | "drivers" | "leaderboards">;
    openTrack: OpenTrackService;
    wsHub: WsHub;
    hooks: VenueServerHooks;
  },
): void {
  const { repos, openTrack, wsHub, hooks } = deps;

  function notifyLapUpdated(updated: LapRecord, previous?: LapRecord): void {
    openTrack.handleLapUpdated(updated, previous);

    broadcastLeaderboardInvalidation(wsHub, repos.leaderboards, {
      sim: updated.sim,
      trackSlug: updated.trackSlug,
      carSlug: updated.carSlug,
    });
    if (
      previous &&
      (previous.trackSlug !== updated.trackSlug ||
        previous.carSlug !== updated.carSlug ||
        previous.sim !== updated.sim)
    ) {
      broadcastLeaderboardInvalidation(wsHub, repos.leaderboards, {
        sim: previous.sim,
        trackSlug: previous.trackSlug,
        carSlug: previous.carSlug,
      });
    }

    const stayIsolatedEventGuest =
      Boolean(previous?.isEventGuest) && Boolean(updated.isEventGuest);
    if (!stayIsolatedEventGuest && hooks.onLapUpdated) {
      void Promise.resolve(hooks.onLapUpdated(updated)).catch(() => {
        // Keep Lap Editor response resilient to hook errors.
      });
    }
  }

  app.get("/api/v1/laps/export.csv", { preHandler: requireStaff }, async (request, reply) => {
    const query = (request.query ?? {}) as Record<string, unknown>;
    const filter = parseLapFilter(query);
    if (query.limit !== undefined) {
      filter.limit = clampPagination(query, { limit: 5000, maxLimit: 5000 }).limit;
    }
    const csv = repos.laps.exportLapsCsv(filter);
    return reply
      .header("Content-Type", "text/csv; charset=utf-8")
      .header("Content-Disposition", 'attachment; filename="openpit-laps.csv"')
      .send(csv);
  });

  app.get("/api/v1/laps", { preHandler: requireRead }, async (request) => {
    const query = (request.query ?? {}) as Record<string, unknown>;
    const staffView = isStaffAuth(request.auth);
    const filter = parseLapFilter(query);
    if (!staffView) {
      delete filter.driverId;
    }
    const { limit, offset } = clampPagination(query, { limit: 100, maxLimit: 500 });
    const all = repos.laps.listLaps(filter);
    const page = all.slice(offset, offset + limit).map((lap) => {
      if (staffView) return lap;
      const { driverId: _driverId, ...rest } = lap;
      return rest;
    });
    return {
      laps: page,
      total: all.length,
      limit,
      offset,
    };
  });

  app.get("/api/v1/laps/:id", { preHandler: requireRead }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const lap = repos.laps.getLapById(id);
    if (!lap) return reply.code(404).send({ error: "Lap not found" });
    if (isStaffAuth(request.auth)) return { lap };
    const { driverId: _driverId, ...rest } = lap;
    return { lap: rest };
  });

  app.patch("/api/v1/laps/:id", { preHandler: requireStaff }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const previous = repos.laps.getLapById(id);
    if (!previous) return reply.code(404).send({ error: "Lap not found" });

    const body = UpdateLapBodySchema.parse(request.body ?? {});
    const patch: UpdateLapInput = { ...body };

    if (body.driverId !== undefined && body.driverId !== null) {
      const targetDriver = repos.drivers.getDriverById(body.driverId);
      if (!targetDriver) {
        throw new AppError("DRIVER_NOT_FOUND", `Driver ${body.driverId} not found`, 404);
      }
      if (body.isEventGuest === undefined) {
        patch.isEventGuest = targetDriver.isEventGuest;
      }
    }

    const updated = repos.laps.updateLap(id, patch);
    if (!updated) return reply.code(404).send({ error: "Lap not found" });

    notifyLapUpdated(updated, previous);
    return { lap: updated };
  });

  app.post("/api/v1/laps/bulk", { preHandler: requireStaff }, async (request) => {
    const body = BulkUpdateLapsBodySchema.parse(request.body);
    const patch: UpdateLapInput = {};

    if (body.action === "invalidate") {
      patch.isValid = false;
      patch.invalidReason = body.invalidReason ?? "bulk_invalidated";
    } else if (body.action === "restore") {
      patch.isValid = true;
      patch.invalidReason = null;
    }

    if (body.driverId !== undefined) {
      if (body.driverId !== null) {
        const targetDriver = repos.drivers.getDriverById(body.driverId);
        if (!targetDriver) {
          throw new AppError("DRIVER_NOT_FOUND", `Driver ${body.driverId} not found`, 404);
        }
        if (body.isEventGuest === undefined) {
          patch.isEventGuest = targetDriver.isEventGuest;
        }
      }
      patch.driverId = body.driverId;
    }
    if (body.trackSlug !== undefined) patch.trackSlug = body.trackSlug;
    if (body.carSlug !== undefined) patch.carSlug = body.carSlug;
    if (body.carClass !== undefined) patch.carClass = body.carClass;
    if (body.isValid !== undefined) patch.isValid = body.isValid;
    if (body.invalidReason !== undefined) patch.invalidReason = body.invalidReason;
    if (body.verifiedContent !== undefined) patch.verifiedContent = body.verifiedContent;
    if (body.fixedSetup !== undefined) patch.fixedSetup = body.fixedSetup;
    if (body.isEventGuest !== undefined) patch.isEventGuest = body.isEventGuest;

    const previousById = new Map<string, LapRecord>();
    for (const id of body.ids) {
      const existing = repos.laps.getLapById(id);
      if (existing) previousById.set(id, existing);
    }

    const updated = repos.laps.bulkUpdateLaps(body.ids, patch);
    for (const lap of updated) {
      notifyLapUpdated(lap, previousById.get(lap.id));
    }

    return {
      laps: updated,
      updatedCount: updated.length,
    };
  });
}
