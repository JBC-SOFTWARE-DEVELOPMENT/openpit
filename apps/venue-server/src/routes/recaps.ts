/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { RecapJobStatus } from "@openpit/extensions";
import { requireRead, requireStaff } from "../auth/plugin.js";
import { AppError } from "../errors.js";
import type { RecapService } from "../services/recap.js";

const createRecapSchema = z.object({
  sessionId: z.string().min(1).max(128),
  rigIds: z.array(z.string().min(1).max(64)).min(1).max(64),
  driverPublicIds: z.array(z.string().min(1).max(128)).max(64).optional(),
  windowStartMs: z.number().finite().min(0),
  windowEndMs: z.number().finite().positive(),
  aspectRatio: z.enum(["16:9", "9:16", "1:1"]).default("16:9"),
  title: z.string().max(160).optional(),
  sponsor: z
    .object({
      name: z.string().min(1).max(120),
      logoUrl: z.string().url().optional(),
      ctaUrl: z.string().url().optional(),
      tagline: z.string().max(160).optional(),
    })
    .optional(),
  inputClip: z.string().min(1).max(256).optional(),
});

const listQuerySchema = z.object({
  sessionId: z.string().optional(),
  status: z.enum(["queued", "rendering", "completed", "failed", "cancelled"]).optional(),
});

const cancelBodySchema = z.object({
  reason: z.string().max(240).optional(),
});

export function registerRecapRoutes(
  app: FastifyInstance,
  deps: { recaps: RecapService },
): void {
  app.get("/api/v1/recaps", { preHandler: requireRead }, async (request, reply) => {
    const query = listQuerySchema.parse(request.query ?? {});
    const jobs = deps.recaps.listJobs({
      sessionId: query.sessionId,
      status: query.status as RecapJobStatus | undefined,
    });
    return reply.send({ enabled: deps.recaps.isEnabled(), jobs });
  });

  app.post("/api/v1/recaps", { preHandler: requireStaff }, async (request, reply) => {
    const body = createRecapSchema.parse(request.body ?? {});
    const job = deps.recaps.enqueue(body);
    return reply.code(201).send({ job });
  });

  app.get<{ Params: { id: string } }>(
    "/api/v1/recaps/:id",
    { preHandler: requireRead },
    async (request, reply) => {
      const job = deps.recaps.getJob(request.params.id);
      if (!job) {
        throw new AppError("RECAP_NOT_FOUND", "Recap job not found", 404);
      }
      return reply.send({ job });
    },
  );

  app.post<{ Params: { id: string } }>(
    "/api/v1/recaps/:id/cancel",
    { preHandler: requireStaff },
    async (request, reply) => {
      const body = cancelBodySchema.parse(request.body ?? {});
      const job = deps.recaps.cancelJob(request.params.id, body.reason);
      return reply.send({ job });
    },
  );

  app.get<{ Params: { id: string } }>(
    "/api/v1/recaps/:id/download",
    { preHandler: requireRead },
    async (request, reply) => {
      const data = await deps.recaps.readRenderedVideo(request.params.id);
      reply
        .header("Content-Type", "video/mp4")
        .header("Cache-Control", "no-store")
        .header("Content-Disposition", `inline; filename="${request.params.id}.mp4"`);
      return reply.send(data);
    },
  );
}
