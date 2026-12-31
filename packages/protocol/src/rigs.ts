/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { z } from "zod";
import { RigStatus, SessionMode, TrafficConfigSchema } from "./common.js";
import { SimId } from "./sims.js";

export { RigStatus };

export const RigLauncherPolicy = z.enum([
  "locked_to_staff",
  "walkup_presets",
  "full_self_service",
]);
export type RigLauncherPolicy = z.infer<typeof RigLauncherPolicy>;

export const RigCheckStatus = z.enum([
  "ready",
  "ready_with_warnings",
  "not_ready",
]);
export type RigCheckStatus = z.infer<typeof RigCheckStatus>;

export const RigCheckItemSchema = z.object({
  name: z.string().min(1),
  status: z.enum(["ok", "warn", "fail"]),
  message: z.string(),
});
export type RigCheckItem = z.infer<typeof RigCheckItemSchema>;

export const RigCheckResultSchema = z.object({
  rigId: z.string().min(1),
  status: RigCheckStatus,
  checkedAt: z.string(),
  items: z.array(RigCheckItemSchema),
});
export type RigCheckResult = z.infer<typeof RigCheckResultSchema>;

export const RigSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  zone: z.string().min(1).default("main"),
  number: z.number().int().positive(),
  status: RigStatus,
  launcherPolicy: RigLauncherPolicy,
  activeSim: SimId.nullable().optional(),
  activeSessionId: z.string().nullable().optional(),
  activeDriverPublicId: z.string().nullable().optional(),
  agentVersion: z.string().nullable().optional(),
  lastHeartbeatAt: z.string().nullable().optional(),
  lastCheckStatus: RigCheckStatus.nullable().optional(),
  ipAddress: z.string().nullable().optional(),
  hardwareProfile: z.record(z.unknown()).optional(),
  enabled: z.boolean().default(true),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Rig = z.infer<typeof RigSchema>;

export const LaunchPresetSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().optional(),
  sim: SimId,
  trackSlug: z.string().min(1),
  carSlug: z.string().min(1),
  sessionMode: SessionMode,
  durationMinutes: z.number().int().positive(),
  maxLaps: z.number().int().positive().nullable().optional(),
  startClockWhenReady: z.boolean().default(true),
  fixedSetup: z.boolean().default(false),
  assistsAllowed: z.boolean().default(true),
  walkupEnabled: z.boolean().default(false),
  weather: z.string().optional(),
  timeOfDay: z.string().optional(),
  trafficConfig: TrafficConfigSchema.nullable().optional(),
  sortOrder: z.number().int().default(0),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type LaunchPreset = z.infer<typeof LaunchPresetSchema>;
