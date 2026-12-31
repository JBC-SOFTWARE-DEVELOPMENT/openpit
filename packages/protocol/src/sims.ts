/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { z } from "zod";

export const SIM_IDS = [
  "ac",
  "acc",
  "iracing",
  "ams2",
  "rf2",
  "lmu",
  "ac-evo",
] as const;

export const SimId = z.enum(SIM_IDS);
export type SimId = z.infer<typeof SimId>;

export const SimCapabilitiesSchema = z.object({
  tier: z.enum(["full", "starter"]),
  offlineCapable: z.boolean(),
  shmTelemetry: z.boolean(),
  udpTelemetry: z.boolean(),
  httpTelemetry: z.boolean(),
  dedicatedServer: z.boolean(),
  serverConfigGen: z.boolean(),
  trafficMode: z.boolean(),
  liveTiming: z.boolean(),
  experimentalShm: z.boolean().default(false),
  notes: z.string().optional(),
});
export type SimCapabilities = z.infer<typeof SimCapabilitiesSchema>;

export const SplinePointSchema = z.object({
  x: z.number().finite(),
  z: z.number().finite(),
});
export type SplinePoint = z.infer<typeof SplinePointSchema>;

export const TrackInfoSchema = z.object({
  sim: SimId,
  slug: z.string().min(1),
  name: z.string().min(1),
  country: z.string().optional(),
  lengthMeters: z.number().positive().optional(),
  pitCount: z.number().int().positive().optional(),
  official: z.boolean().default(true),
  layout: z.string().optional(),
  spline: z.array(SplinePointSchema).optional(),
  svgPath: z.string().optional(),
});
export type TrackInfo = z.infer<typeof TrackInfoSchema>;

export const CarInfoSchema = z.object({
  sim: SimId,
  slug: z.string().min(1),
  name: z.string().min(1),
  carClass: z.string().min(1),
  official: z.boolean().default(true),
  brand: z.string().optional(),
  year: z.number().int().optional(),
});
export type CarInfo = z.infer<typeof CarInfoSchema>;
