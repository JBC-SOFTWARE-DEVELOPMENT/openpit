/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { z } from "zod";

export const RigStatus = z.enum([
  "offline",
  "idle",
  "demo",
  "waiting_start",
  "running",
  "paused",
  "ending",
]);
export type RigStatus = z.infer<typeof RigStatus>;

export const SessionMode = z.enum([
  "practice",
  "hotlap",
  "race_ai",
  "race_group",
  "traffic",
]);
export type SessionMode = z.infer<typeof SessionMode>;

export const TrafficConfigSchema = z.object({
  enabled: z.boolean().default(true),
  lives: z.number().int().min(1).max(9).default(3),
  nearMissDistanceMeters: z.number().positive().default(2.8),
  minSpeedKmh: z.number().nonnegative().default(80),
  nearMissCooldownMs: z.number().int().nonnegative().default(1500),
  comboDecayMs: z.number().int().positive().default(4000),
  density: z.enum(["low", "medium", "high", "extreme"]).default("medium"),
});
export type TrafficConfig = z.infer<typeof TrafficConfigSchema>;
