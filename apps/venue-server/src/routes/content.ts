/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ContentCategory } from "@openpit/extensions";
import { requireReadOrRig } from "../auth/plugin.js";
import { AppError } from "../errors.js";
import {
  DEFAULT_CHUNK_BYTES,
  MAX_CHUNK_BYTES,
  type ContentSyncService,
} from "../services/content-sync.js";

const categorySchema = z.enum(["car", "track", "csp", "app"]);

const planBodySchema = z.object({
  entries: z
    .array(
      z.object({
        category: categorySchema,
        path: z.string().min(1).max(512),
        sizeBytes: z.number().int().min(0),
        sha256: z.string().regex(/^[0-9a-f]{64}$/i),
      }),
    )
    .default([]),
  chunkSizeBytes: z.number().int().min(1).max(MAX_CHUNK_BYTES).optional(),
});

const chunkQuerySchema = z.object({
  category: categorySchema,
  path: z.string().min(1).max(512),
  offset: z.coerce.number().int().min(0).default(0),
  length: z.coerce.number().int().min(0).max(MAX_CHUNK_BYTES),
});

export function registerContentRoutes(
  app: FastifyInstance,
  deps: { contentSync: ContentSyncService },
): void {
  app.get("/api/v1/content/manifest", { preHandler: requireReadOrRig }, async (_request, reply) => {
    if (!deps.contentSync.isEnabled()) {
      return reply.send({ enabled: false, manifest: null });
    }
    const manifest = await deps.contentSync.getManifest();
    return reply.send({ enabled: true, manifest });
  });

  app.post("/api/v1/content/plan", { preHandler: requireReadOrRig }, async (request, reply) => {
    const parsed = planBodySchema.parse(request.body ?? {});
    const result = await deps.contentSync.planForRig(
      parsed.entries,
      parsed.chunkSizeBytes ?? DEFAULT_CHUNK_BYTES,
    );
    return reply.send(result);
  });

  app.get("/api/v1/content/chunk", { preHandler: requireReadOrRig }, async (request, reply) => {
    const parsed = chunkQuerySchema.safeParse(request.query ?? {});
    if (!parsed.success) {
      throw new AppError("INVALID_CHUNK_QUERY", "Invalid content chunk query parameters", 400);
    }
    const { category, path, offset, length } = parsed.data;
    const chunk = await deps.contentSync.readChunk({
      category: category as ContentCategory,
      path,
      offset,
      length,
    });
    reply
      .header("Content-Type", "application/octet-stream")
      .header("Cache-Control", "no-store")
      .header("X-OpenPit-Chunk-Sha256", chunk.sha256)
      .header("X-OpenPit-Total-Size", String(chunk.totalSizeBytes));
    return reply.send(chunk.data);
  });
}
