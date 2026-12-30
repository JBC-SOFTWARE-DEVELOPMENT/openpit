/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { SimId, TrafficConfigSchema } from "@openpit/protocol";
import { requireRead, requireStaff } from "../auth/plugin.js";
import type { SimulatorManager } from "../services/simulator-manager.js";

const StartSimulatorBodySchema = z.object({
  rigCount: z.number().int().min(1).max(8).optional(),
  sim: SimId.optional(),
  trackSlug: z.string().min(1).optional(),
  carSlug: z.string().min(1).optional(),
  mode: z.enum(["race_group", "hotlap", "traffic"]).optional(),
  tickIntervalMs: z.number().int().min(16).max(5000).optional(),
  autoTick: z.boolean().optional(),
  trafficConfig: TrafficConfigSchema.partial().optional(),
});

const StepSimulatorBodySchema = z.object({
  deltaMs: z.number().finite().positive().max(600_000),
});

export function registerSimulatorRoutes(
  app: FastifyInstance,
  deps: { simulator: SimulatorManager },
): void {
  const { simulator } = deps;

  app.get("/api/v1/simulator", { preHandler: requireRead }, async () => {
    return simulator.getStatus();
  });

  app.post("/api/v1/simulator/start", { preHandler: requireStaff }, async (request) => {
    const body = StartSimulatorBodySchema.parse(request.body ?? {});
    return simulator.start(body);
  });

  app.post("/api/v1/simulator/stop", { preHandler: requireStaff }, async () => {
    return simulator.stop();
  });

  app.post("/api/v1/simulator/step", { preHandler: requireStaff }, async (request) => {
    const body = StepSimulatorBodySchema.parse(request.body);
    return simulator.step(body.deltaMs);
  });
}
