/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { z } from "zod";
import { RigStatus, SessionMode, TrafficConfigSchema } from "./common.js";
import type { TrafficConfig } from "./common.js";
import { SimId } from "./sims.js";

export { SessionMode, TrafficConfigSchema };
export type { TrafficConfig };

export const SessionType = z.enum([
  "solo",
  "group",
  "open_track",
  "challenge",
  "league",
  "demo",
]);
export type SessionType = z.infer<typeof SessionType>;

export const SessionStatus = z.enum([
  "pending",
  "waiting_start",
  "running",
  "paused",
  "ending",
  "completed",
  "cancelled",
]);
export type SessionStatus = z.infer<typeof SessionStatus>;

export const SessionSchema = z.object({
  id: z.string().min(1),
  type: SessionType,
  mode: SessionMode,
  status: SessionStatus,
  sim: SimId,
  zone: z.string().min(1).default("main"),
  title: z.string().min(1).optional(),
  trackSlug: z.string().min(1),
  carSlug: z.string().min(1),
  presetId: z.string().nullable().optional(),
  durationMinutes: z.number().int().positive(),
  maxLaps: z.number().int().positive().nullable().optional(),
  startClockWhenReady: z.boolean().default(true),
  autoStartDeadlineAt: z.string().nullable().optional(),
  synchronizedGroupStart: z.boolean().default(false),
  fixedSetup: z.boolean().default(false),
  assistsAllowed: z.boolean().default(true),
  trafficConfig: TrafficConfigSchema.nullable().optional(),
  serverHost: z.string().nullable().optional(),
  serverPort: z.number().int().positive().nullable().optional(),
  joinCode: z.string().nullable().optional(),
  startedAt: z.string().nullable().optional(),
  endedAt: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Session = z.infer<typeof SessionSchema>;

export const SessionRigSchema = z.object({
  id: z.string().min(1),
  sessionId: z.string().min(1),
  rigId: z.string().min(1),
  driverId: z.string().nullable().optional(),
  driverPublicId: z.string().nullable().optional(),
  driverDisplayName: z.string().nullable().optional(),
  carSlug: z.string().min(1),
  status: RigStatus,
  readyAt: z.string().nullable().optional(),
  clockStartedAt: z.string().nullable().optional(),
  clockEndsAt: z.string().nullable().optional(),
  extendedSeconds: z.number().int().nonnegative().default(0),
  pausedAt: z.string().nullable().optional(),
  pausedTotalSeconds: z.number().int().nonnegative().default(0),
  endedAt: z.string().nullable().optional(),
  position: z.number().int().positive().nullable().optional(),
});
export type SessionRig = z.infer<typeof SessionRigSchema>;

export const OpenTrackEventSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  slug: z.string().min(1),
  sim: SimId,
  trackSlug: z.string().min(1),
  carSlug: z.string().min(1),
  mode: z.enum(["laps", "traffic", "time"]),
  targetLaps: z.number().int().positive().nullable().optional(),
  durationMinutes: z.number().int().positive(),
  trafficConfig: TrafficConfigSchema.nullable().optional(),
  rigIds: z.array(z.string().min(1)),
  status: z.enum(["draft", "active", "paused", "completed"]),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type OpenTrackEvent = z.infer<typeof OpenTrackEventSchema>;

export const OpenTrackGuestSchema = z.object({
  id: z.string().min(1),
  eventId: z.string().min(1),
  driverId: z.string().nullable().optional(),
  displayName: z.string().min(1),
  status: z.enum(["queued", "assigned", "running", "paused", "done", "skipped"]),
  queuePosition: z.number().int().nonnegative(),
  assignedRigId: z.string().nullable().optional(),
  activeSessionId: z.string().nullable().optional(),
  runsCompleted: z.number().int().nonnegative().default(0),
  bestLapMs: z.number().int().positive().nullable().optional(),
  bestTrafficScore: z.number().int().nonnegative().nullable().optional(),
  extraSeconds: z.number().int().nonnegative().default(0),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type OpenTrackGuest = z.infer<typeof OpenTrackGuestSchema>;

export const LapSchema = z.object({
  id: z.string().min(1),
  sessionId: z.string().min(1),
  rigId: z.string().min(1),
  driverId: z.string().nullable().optional(),
  driverPublicId: z.string().nullable().optional(),
  sim: SimId,
  trackSlug: z.string().min(1),
  carSlug: z.string().min(1),
  carClass: z.string().optional(),
  lapNumber: z.number().int().nonnegative(),
  lapTimeMs: z.number().int().positive(),
  sectorTimesMs: z.array(z.number().int().positive()).default([]),
  isValid: z.boolean(),
  invalidReason: z.string().nullable().optional(),
  verifiedContent: z.boolean().default(false),
  fixedSetup: z.boolean().default(false),
  assistsUsed: z.array(z.string()).default([]),
  version: z.number().int().positive().default(1),
  retracted: z.boolean().default(false),
  recordedAt: z.string(),
  updatedAt: z.string().optional(),
});
export type Lap = z.infer<typeof LapSchema>;

export const TrafficRunSchema = z.object({
  id: z.string().min(1),
  sessionId: z.string().min(1),
  rigId: z.string().min(1),
  driverId: z.string().nullable().optional(),
  driverPublicId: z.string().nullable().optional(),
  score: z.number().int().nonnegative(),
  maxCombo: z.number().int().nonnegative(),
  nearMissCount: z.number().int().nonnegative(),
  crashCount: z.number().int().nonnegative(),
  livesInitial: z.number().int().min(1).max(9),
  livesRemaining: z.number().int().min(0).max(9),
  topSpeedKmh: z.number().nonnegative(),
  distanceKm: z.number().nonnegative().default(0),
  endedByZeroLives: z.boolean().default(false),
  startedAt: z.string(),
  endedAt: z.string().nullable().optional(),
});
export type TrafficRun = z.infer<typeof TrafficRunSchema>;

export const TelemetryFrameSchema = z.object({
  rigId: z.string().min(1),
  sim: SimId,
  timestampMs: z.number().nonnegative(),
  trackSlug: z.string().min(1),
  carSlug: z.string().min(1),
  speedKmh: z.number().finite(),
  rpm: z.number().finite().nonnegative(),
  gear: z.number().int(),
  throttle: z.number().min(0).max(1),
  brake: z.number().min(0).max(1),
  steer: z.number().min(-1).max(1),
  lapNumber: z.number().int().nonnegative(),
  currentLapMs: z.number().nonnegative(),
  lastLapMs: z.number().nonnegative().nullable().optional(),
  bestLapMs: z.number().nonnegative().nullable().optional(),
  sectorIndex: z.number().int().nonnegative(),
  normalizedSplinePos: z.number().min(0).max(1),
  worldX: z.number().finite(),
  worldZ: z.number().finite(),
  isValidLap: z.boolean(),
  inPit: z.boolean(),
  flags: z.array(z.string()).default([]),
  fixedSetup: z.boolean().optional(),
  assistsUsed: z.array(z.string()).optional(),
});
export type TelemetryFrame = z.infer<typeof TelemetryFrameSchema>;

export const IncidentEventSchema = z.object({
  id: z.string().min(1).optional(),
  sessionId: z.string().nullable().optional(),
  rigId: z.string().min(1),
  sim: SimId,
  type: z.enum([
    "collision",
    "off_track",
    "cut",
    "spin",
    "pit_speeding",
    "wrong_way",
    "other",
  ]),
  severity: z.enum(["info", "minor", "major"]).default("minor"),
  speedKmh: z.number().nonnegative().optional(),
  otherRigId: z.string().nullable().optional(),
  message: z.string().optional(),
  timestampMs: z.number().nonnegative(),
});
export type IncidentEvent = z.infer<typeof IncidentEventSchema>;

export const TrafficScoreEventSchema = z.object({
  sessionId: z.string().min(1),
  rigId: z.string().min(1),
  type: z.enum([
    "near_miss",
    "speed_bonus",
    "combo_reset",
    "crash",
    "lives_exhausted",
  ]),
  pointsDelta: z.number().int(),
  totalScore: z.number().int().nonnegative(),
  combo: z.number().int().nonnegative(),
  livesRemaining: z.number().int().min(0).max(9),
  speedKmh: z.number().nonnegative(),
  distanceMeters: z.number().nonnegative().optional(),
  timestampMs: z.number().nonnegative(),
});
export type TrafficScoreEvent = z.infer<typeof TrafficScoreEventSchema>;
