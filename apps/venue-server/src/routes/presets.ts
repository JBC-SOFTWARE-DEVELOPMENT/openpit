/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { RigRepository } from "@openpit/database";
import { SessionMode, SimId, TrafficConfigSchema } from "@openpit/protocol";
import { requireAdmin, requireReadOrRig } from "../auth/plugin.js";

const CreatePresetBodySchema = z.object({
  name: z.string().trim().min(1).max(120),
  sim: SimId,
  mode: SessionMode,
  trackSlug: z.string().trim().min(1),
  carSlug: z.string().trim().min(1),
  durationMinutes: z.number().int().positive().max(480),
  aiCount: z.number().int().min(0).max(40).default(0),
  aiStrength: z.number().int().min(0).max(120).nullable().optional(),
  weather: z.string().nullable().optional(),
  timeOfDay: z.string().nullable().optional(),
  assists: z.record(z.unknown()).default({}),
  trafficConfig: TrafficConfigSchema.nullable().optional(),
  startClockWhenReady: z.boolean().default(true),
  sortOrder: z.number().int().default(0),
});

const UpdatePresetBodySchema = CreatePresetBodySchema.partial();

export function registerPresetRoutes(
  app: FastifyInstance,
  deps: { rigs: RigRepository; now: () => number },
): void {
  const { rigs, now } = deps;

  app.get("/api/v1/presets", { preHandler: requireReadOrRig }, async (request) => {
    const query = request.query as Record<string, unknown> | undefined;
    const parsedSim = typeof query?.sim === "string" ? SimId.safeParse(query.sim) : null;
    const sim = parsedSim?.success ? parsedSim.data : undefined;
    return { presets: rigs.listLaunchPresets(sim) };
  });

  app.get("/api/v1/presets/:id", { preHandler: requireReadOrRig }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const preset = rigs.getLaunchPresetById(id);
    if (!preset) return reply.code(404).send({ error: "Preset not found" });
    return { preset };
  });

  app.post("/api/v1/presets", { preHandler: requireAdmin }, async (request, reply) => {
    const body = CreatePresetBodySchema.parse(request.body);
    const preset = rigs.createLaunchPreset({
      ...body,
      createdAt: new Date(now()).toISOString(),
    });
    return reply.code(201).send({ preset });
  });

  app.patch("/api/v1/presets/:id", { preHandler: requireAdmin }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = UpdatePresetBodySchema.parse(request.body);
    const preset = rigs.updateLaunchPreset(id, body);
    if (!preset) return reply.code(404).send({ error: "Preset not found" });
    return { preset };
  });

  app.delete("/api/v1/presets/:id", { preHandler: requireAdmin }, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!rigs.deleteLaunchPreset(id)) {
      return reply.code(404).send({ error: "Preset not found" });
    }
    return { ok: true };
  });
}
