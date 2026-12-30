/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { LeaderboardFilters, LeaderboardQueryOptions } from "@openpit/database";
import { LeaderboardOrientation, SimId } from "@openpit/protocol";
import { requireRead, requireStaff } from "../auth/plugin.js";
import { AppError } from "../errors.js";
import {
  broadcastLeaderboardInvalidation,
  slugify,
  uniqueConstraintError,
} from "../services/leaderboard-events.js";
import type { VenueServerRepos } from "../types.js";
import type { WsHub } from "../ws/hub.js";

const LeaderboardFiltersSchema = z.object({
  sim: SimId.optional(),
  trackSlug: z.string().trim().min(1).optional(),
  carSlug: z.string().trim().min(1).optional(),
  carClass: z.string().trim().min(1).optional(),
  organizationId: z.string().trim().min(1).optional(),
  organizationSlug: z.string().trim().min(1).optional(),
  from: z.string().trim().min(1).optional(),
  to: z.string().trim().min(1).optional(),
  verifiedOnly: z.boolean().optional(),
  fixedSetupOnly: z.boolean().optional(),
  includeEventGuests: z.boolean().optional(),
});

const CreateLeaderboardBodySchema = z.object({
  slug: z.string().trim().min(1).max(80),
  title: z.string().trim().min(1).max(120),
  mode: z.enum(["laps", "traffic"]).default("laps"),
  orientation: LeaderboardOrientation.default("landscape"),
  theme: z.record(z.unknown()).default({}),
  filters: LeaderboardFiltersSchema.default({}),
  includeGlobalTimes: z.boolean().default(false),
  maxRows: z.number().int().min(1).max(200).default(15),
  sponsorLogos: z.array(z.string()).default([]),
});

const UpdateLeaderboardBodySchema = CreateLeaderboardBodySchema.partial();

export function registerLeaderboardRoutes(
  app: FastifyInstance,
  deps: {
    repos: Pick<VenueServerRepos, "leaderboards">;
    wsHub: WsHub;
    now: () => number;
  },
): void {
  const { repos, wsHub, now } = deps;

  // Public TV/web leaderboard read endpoints (zero PII)
  app.get("/api/v1/public/leaderboards", async () => {
    return { leaderboards: repos.leaderboards.listBoards() };
  });

  app.get("/api/v1/public/leaderboards/:slug", async (request, reply) => {
    const { slug } = request.params as { slug: string };
    const board = repos.leaderboards.getBoardBySlug(slug);
    if (!board) return reply.code(404).send({ error: "Leaderboard not found" });

    const query = (request.query ?? {}) as Record<string, unknown>;
    const options: LeaderboardQueryOptions = {};
    if (typeof query.sim === "string") {
      const parsed = SimId.safeParse(query.sim);
      if (parsed.success) options.sim = parsed.data;
    }
    if (typeof query.trackSlug === "string" && query.trackSlug.trim()) {
      options.trackSlug = query.trackSlug.trim();
    }
    if (typeof query.carSlug === "string" && query.carSlug.trim()) {
      options.carSlug = query.carSlug.trim();
    }
    if (typeof query.carClass === "string" && query.carClass.trim()) {
      options.carClass = query.carClass.trim();
    }
    if (typeof query.organizationSlug === "string" && query.organizationSlug.trim()) {
      options.organizationSlug = query.organizationSlug.trim();
    }
    if (typeof query.from === "string" && query.from.trim()) {
      options.from = query.from.trim();
    }
    if (typeof query.to === "string" && query.to.trim()) {
      options.to = query.to.trim();
    }
    if (query.verifiedOnly === "true") options.verifiedOnly = true;
    if (query.verifiedOnly === "false") options.verifiedOnly = false;
    if (query.fixedSetupOnly === "true") options.fixedSetupOnly = true;
    if (query.fixedSetupOnly === "false") options.fixedSetupOnly = false;
    if (query.includeGlobalTimes === "true") options.includeGlobalTimes = true;
    if (query.includeGlobalTimes === "false") options.includeGlobalTimes = false;

    const rawMax = query.maxRows ?? query.limit;
    if (rawMax !== undefined && rawMax !== "") {
      const parsed = Number(rawMax);
      if (Number.isFinite(parsed)) {
        options.maxRows = Math.min(200, Math.max(1, Math.trunc(parsed)));
      }
    }

    const entries = repos.leaderboards.queryLeaderboard(board, options);
    return {
      leaderboard: board,
      entries,
      totalEntries: entries.length,
      generatedAt: new Date(now()).toISOString(),
    };
  });

  // Staff / Read endpoints
  app.get("/api/v1/leaderboards", { preHandler: requireRead }, async () => {
    return { leaderboards: repos.leaderboards.listBoards() };
  });

  app.get("/api/v1/leaderboards/:id", { preHandler: requireRead }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const board = repos.leaderboards.getBoardById(id) ?? repos.leaderboards.getBoardBySlug(id);
    if (!board) return reply.code(404).send({ error: "Leaderboard not found" });
    return { leaderboard: board };
  });

  app.post("/api/v1/leaderboards", { preHandler: requireStaff }, async (request, reply) => {
    const body = CreateLeaderboardBodySchema.parse(request.body);
    const normalizedSlug = slugify(body.slug, "board");
    const filters: LeaderboardFilters = {
      ...body.filters,
      // Default general boards to exclude isolated Open Track event guests unless explicitly enabled.
      includeEventGuests: body.filters.includeEventGuests ?? false,
    };

    try {
      const board = repos.leaderboards.createBoard({
        ...body,
        slug: normalizedSlug,
        filters,
        createdAt: new Date(now()).toISOString(),
      });
      broadcastLeaderboardInvalidation(wsHub, repos.leaderboards, {
        leaderboardIds: [board.id],
        sim: board.filters.sim,
        trackSlug: board.filters.trackSlug,
        carSlug: board.filters.carSlug,
      });
      return reply.code(201).send({ leaderboard: board });
    } catch (err) {
      if (uniqueConstraintError(err)) {
        throw new AppError(
          "SLUG_EXISTS",
          `Leaderboard slug "${normalizedSlug}" already exists`,
          409,
        );
      }
      throw err;
    }
  });

  app.patch("/api/v1/leaderboards/:id", { preHandler: requireStaff }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const existing = repos.leaderboards.getBoardById(id);
    if (!existing) return reply.code(404).send({ error: "Leaderboard not found" });

    const body = UpdateLeaderboardBodySchema.parse(request.body);
    const mergedFilters =
      body.filters !== undefined
        ? {
            ...body.filters,
            includeEventGuests:
              body.filters.includeEventGuests ?? existing.filters.includeEventGuests ?? false,
          }
        : undefined;

    try {
      const updated = repos.leaderboards.updateBoard(id, {
        ...body,
        ...(mergedFilters !== undefined ? { filters: mergedFilters } : {}),
        ...(body.slug ? { slug: slugify(body.slug, "board") } : {}),
      });
      if (!updated) return reply.code(404).send({ error: "Leaderboard not found" });
      broadcastLeaderboardInvalidation(wsHub, repos.leaderboards, {
        leaderboardIds: [updated.id],
        sim: updated.filters.sim,
        trackSlug: updated.filters.trackSlug,
        carSlug: updated.filters.carSlug,
      });
      return { leaderboard: updated };
    } catch (err) {
      if (uniqueConstraintError(err)) {
        throw new AppError("SLUG_EXISTS", "Leaderboard slug already exists", 409);
      }
      throw err;
    }
  });

  app.delete("/api/v1/leaderboards/:id", { preHandler: requireStaff }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const existing = repos.leaderboards.getBoardById(id);
    if (!existing) return reply.code(404).send({ error: "Leaderboard not found" });
    repos.leaderboards.deleteBoard(id);
    broadcastLeaderboardInvalidation(wsHub, repos.leaderboards, {
      leaderboardIds: [id],
      sim: existing.filters.sim,
      trackSlug: existing.filters.trackSlug,
      carSlug: existing.filters.carSlug,
    });
    return { ok: true };
  });
}
