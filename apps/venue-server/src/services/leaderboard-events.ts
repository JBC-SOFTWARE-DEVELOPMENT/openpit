/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { LeaderboardRepository } from "@openpit/database";
import type { SimId } from "@openpit/protocol";
import type { WsHub } from "../ws/hub.js";

export function slugify(text: string, fallback = "item"): string {
  const slug = text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return slug.length > 0 ? slug : fallback;
}

export function clampPagination(
  query: Record<string, unknown> | undefined,
  defaults: { limit?: number; maxLimit?: number } = {},
): { limit: number; offset: number } {
  const defaultLimit = defaults.limit ?? 100;
  const maxLimit = defaults.maxLimit ?? 500;

  let limit = defaultLimit;
  if (query?.limit !== undefined && query.limit !== "") {
    const parsed = Number(query.limit);
    if (Number.isFinite(parsed)) {
      limit = Math.trunc(parsed);
    }
  }
  limit = Math.min(maxLimit, Math.max(1, limit));

  let offset = 0;
  if (query?.offset !== undefined && query.offset !== "") {
    const parsed = Number(query.offset);
    if (Number.isFinite(parsed)) {
      offset = Math.trunc(parsed);
    }
  }
  offset = Math.max(0, offset);

  return { limit, offset };
}

export function broadcastLeaderboardInvalidation(
  wsHub: WsHub,
  leaderboards: LeaderboardRepository,
  params: {
    sim?: SimId;
    trackSlug?: string;
    carSlug?: string;
    leaderboardIds?: string[];
  },
): void {
  const matchedIds = new Set<string>(params.leaderboardIds ?? []);

  for (const board of leaderboards.listBoards()) {
    const f = board.filters;
    const simOk = !params.sim || !f.sim || f.sim === params.sim;
    const trackOk = !params.trackSlug || !f.trackSlug || f.trackSlug === params.trackSlug;
    const carOk = !params.carSlug || !f.carSlug || f.carSlug === params.carSlug;
    if (simOk && trackOk && carOk) {
      matchedIds.add(board.id);
    }
  }

  wsHub.broadcastLive({
    type: "leaderboard.invalidated",
    leaderboardIds: [...matchedIds],
    ...(params.sim ? { sim: params.sim } : {}),
    ...(params.trackSlug ? { trackSlug: params.trackSlug } : {}),
    ...(params.carSlug ? { carSlug: params.carSlug } : {}),
  });
}

export function uniqueConstraintError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.toLowerCase().includes("unique constraint");
}
