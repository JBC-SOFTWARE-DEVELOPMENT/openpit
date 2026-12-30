/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { FederationPeerRecord, OutboxStatus } from "@openpit/database";
import { SimId } from "@openpit/protocol";
import { requireAdmin, requireStaff } from "../auth/plugin.js";
import type { FederationClient } from "../services/federation-client.js";
import { clampPagination } from "../services/leaderboard-events.js";
import { stripForbiddenPii } from "../services/webhooks.js";
import type { VenueServerRepos } from "../types.js";

const HttpUrlSchema = z
  .string()
  .trim()
  .url()
  .refine((val) => {
    try {
      const protocol = new URL(val).protocol;
      return protocol === "http:" || protocol === "https:";
    } catch {
      return false;
    }
  }, "hubUrl must use http or https protocol");

const CreatePeerBodySchema = z.object({
  hubName: z.string().trim().min(1).max(120),
  hubUrl: HttpUrlSchema,
  venueSlug: z.string().trim().min(1).max(120),
  sharedSecret: z.string().min(1).max(256),
  enabled: z.boolean().default(true),
  publishLaps: z.boolean().default(true),
  pullGlobal: z.boolean().default(true),
});

const UpdatePeerBodySchema = CreatePeerBodySchema.partial();

const SyncBodySchema = z.object({
  peerId: z.string().trim().min(1).optional(),
});

const PullBodySchema = z.object({
  peerId: z.string().trim().min(1),
  sim: SimId.optional(),
  trackSlug: z.string().trim().min(1).optional(),
  carSlug: z.string().trim().min(1).optional(),
  carClass: z.string().trim().min(1).optional(),
  officialOnly: z.boolean().optional(),
  fixedSetupOnly: z.boolean().optional(),
  limit: z.number().int().min(1).max(500).optional(),
});

function toSafePeer(record: FederationPeerRecord) {
  return {
    id: record.id,
    hubName: record.hubName,
    hubUrl: record.hubUrl,
    venueSlug: record.venueSlug,
    hasSharedSecret: record.sharedSecret.length > 0,
    enabled: record.enabled,
    publishLaps: record.publishLaps,
    pullGlobal: record.pullGlobal,
    lastSyncAt: record.lastSyncAt,
    lastError: record.lastError,
    createdAt: record.createdAt,
  };
}

export function registerFederationRoutes(
  app: FastifyInstance,
  deps: {
    repos: Pick<VenueServerRepos, "federation">;
    federation: FederationClient;
    now: () => number;
  },
): void {
  const { repos, federation, now } = deps;

  app.get("/api/v1/federation/peers", { preHandler: requireStaff }, async () => {
    return { peers: repos.federation.listPeers().map(toSafePeer) };
  });

  app.post("/api/v1/federation/peers", { preHandler: requireAdmin }, async (request, reply) => {
    const body = CreatePeerBodySchema.parse(request.body);
    const created = repos.federation.createPeer({
      ...body,
      createdAt: new Date(now()).toISOString(),
    });
    return reply.code(201).send({ peer: toSafePeer(created) });
  });

  app.patch("/api/v1/federation/peers/:id", { preHandler: requireAdmin }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = UpdatePeerBodySchema.parse(request.body);
    const updated = repos.federation.updatePeer(id, body);
    if (!updated) return reply.code(404).send({ error: "Federation peer not found" });
    return { peer: toSafePeer(updated) };
  });

  app.delete("/api/v1/federation/peers/:id", { preHandler: requireAdmin }, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!repos.federation.deletePeer(id)) {
      return reply.code(404).send({ error: "Federation peer not found" });
    }
    return { ok: true };
  });

  app.get("/api/v1/federation/outbox", { preHandler: requireStaff }, async (request) => {
    const query = (request.query ?? {}) as Record<string, unknown>;
    const peerId =
      typeof query.peerId === "string" && query.peerId.trim() ? query.peerId.trim() : undefined;
    const statusRaw = typeof query.status === "string" ? query.status : undefined;
    const status: OutboxStatus | undefined =
      statusRaw === "pending" || statusRaw === "delivered" || statusRaw === "dead"
        ? statusRaw
        : undefined;
    const { limit, offset } = clampPagination(query, { limit: 100, maxLimit: 500 });

    const all = repos.federation.listOutbox({ peerId, status });
    const items = all.slice(offset, offset + limit).map((item) => ({
      ...item,
      payload: stripForbiddenPii(item.payload),
    }));
    return {
      outbox: items,
      total: all.length,
      limit,
      offset,
    };
  });

  app.post("/api/v1/federation/sync", { preHandler: requireStaff }, async (request) => {
    const body = SyncBodySchema.parse(request.body ?? {});
    return federation.flushPending(body.peerId);
  });

  app.post("/api/v1/federation/pull", { preHandler: requireStaff }, async (request) => {
    const body = PullBodySchema.parse(request.body ?? {});
    const { peerId, ...filters } = body;
    return federation.pullGlobalTimes(peerId, filters);
  });
}
