/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { z } from "zod";
import { RigStatus, SessionMode, TrafficConfigSchema } from "./common.js";
import { PublicDriverSchema } from "./drivers.js";
import { McpApprovalSchema } from "./mcp.js";
import { RigCheckResultSchema, RigLauncherPolicy, RigSchema } from "./rigs.js";
import {
  IncidentEventSchema,
  LapSchema,
  OpenTrackGuestSchema,
  TelemetryFrameSchema,
  TrafficScoreEventSchema,
} from "./sessions.js";
import { SimId } from "./sims.js";

export const RigToServerMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("rig.hello"),
    rigId: z.string().min(1),
    agentVersion: z.string().min(1),
    hostname: z.string().optional(),
    os: z.string().optional(),
    simsAvailable: z.array(SimId),
  }),
  z.object({
    type: z.literal("rig.heartbeat"),
    rigId: z.string().min(1),
    status: RigStatus,
    activeSim: SimId.nullable().optional(),
    timestampMs: z.number().nonnegative(),
  }),
  z.object({
    type: z.literal("rig.check"),
    rigId: z.string().min(1),
    result: RigCheckResultSchema,
  }),
  z.object({
    type: z.literal("rig.telemetry"),
    rigId: z.string().min(1),
    frame: TelemetryFrameSchema,
  }),
  z.object({
    type: z.literal("rig.lap_completed"),
    rigId: z.string().min(1),
    sessionId: z.string().nullable().optional(),
    lap: LapSchema,
  }),
  z.object({
    type: z.literal("rig.incident"),
    rigId: z.string().min(1),
    incident: IncidentEventSchema,
  }),
  z.object({
    type: z.literal("rig.session_state"),
    rigId: z.string().min(1),
    sessionId: z.string().nullable().optional(),
    state: RigStatus,
    sim: SimId.nullable().optional(),
    message: z.string().optional(),
    timestampMs: z.number().nonnegative(),
  }),
  z.object({
    type: z.literal("rig.input_nav"),
    rigId: z.string().min(1),
    action: z.enum(["up", "down", "left", "right", "confirm", "back", "menu"]),
    source: z.string().optional(),
    timestampMs: z.number().nonnegative(),
  }),
]);
export type RigToServerMessage = z.infer<typeof RigToServerMessageSchema>;

export const ServerToRigMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("server.welcome"),
    rigId: z.string().min(1),
    serverVersion: z.string().min(1),
    launcherPolicy: RigLauncherPolicy,
    serverTimeMs: z.number().nonnegative(),
  }),
  z.object({
    type: z.literal("rig.launch"),
    sessionId: z.string().min(1),
    sim: SimId,
    trackSlug: z.string().min(1),
    carSlug: z.string().min(1),
    sessionMode: SessionMode,
    durationMinutes: z.number().int().positive(),
    serverHost: z.string().nullable().optional(),
    serverPort: z.number().int().positive().nullable().optional(),
    joinUri: z.string().nullable().optional(),
    driverDisplayName: z.string().nullable().optional(),
    fixedSetup: z.boolean().optional(),
    assistsAllowed: z.boolean().optional(),
    trafficConfig: TrafficConfigSchema.nullable().optional(),
  }),
  z.object({
    type: z.literal("rig.start_clock"),
    sessionId: z.string().min(1),
    clockStartedAt: z.string(),
    clockEndsAt: z.string(),
  }),
  z.object({
    type: z.literal("rig.extend_time"),
    sessionId: z.string().min(1),
    addSeconds: z.number().int().positive(),
    clockEndsAt: z.string(),
  }),
  z.object({
    type: z.literal("rig.pause"),
    sessionId: z.string().min(1),
    reason: z.string().optional(),
  }),
  z.object({
    type: z.literal("rig.resume"),
    sessionId: z.string().min(1),
    clockEndsAt: z.string().optional(),
  }),
  z.object({
    type: z.literal("rig.end_session"),
    sessionId: z.string().min(1),
    reason: z.string().optional(),
    showScoreCard: z.boolean().default(true),
    summary: z.record(z.unknown()).optional(),
  }),
  z.object({
    type: z.literal("rig.run_check"),
    requestId: z.string().min(1),
  }),
  z.object({
    type: z.literal("rig.message"),
    text: z.string().min(1),
    level: z.enum(["info", "warning", "alert"]).default("info"),
    durationMs: z.number().int().positive().default(5000),
  }),
  z.object({
    type: z.literal("rig.demo_control"),
    action: z.enum(["start", "stop", "reset"]),
    sim: SimId.optional(),
    trackSlug: z.string().optional(),
  }),
]);
export type ServerToRigMessage = z.infer<typeof ServerToRigMessageSchema>;

export const LiveBroadcastMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("rig.updated"),
    rig: RigSchema,
  }),
  z.object({
    type: z.literal("telemetry.batch"),
    frames: z.array(TelemetryFrameSchema),
    sentAtMs: z.number().nonnegative(),
  }),
  z.object({
    type: z.literal("lap.completed"),
    lap: LapSchema,
    driver: PublicDriverSchema.nullable().optional(),
  }),
  z.object({
    type: z.literal("traffic.updated"),
    event: TrafficScoreEventSchema,
  }),
  z.object({
    type: z.literal("leaderboard.invalidated"),
    leaderboardIds: z.array(z.string()).default([]),
    sim: SimId.optional(),
    trackSlug: z.string().optional(),
    carSlug: z.string().optional(),
  }),
  z.object({
    type: z.literal("open_track.queue_updated"),
    eventId: z.string().min(1),
    guests: z.array(OpenTrackGuestSchema),
  }),
  z.object({
    type: z.literal("ai.approval_requested"),
    approval: McpApprovalSchema,
  }),
  z.object({
    type: z.literal("ai.approval_resolved"),
    approval: McpApprovalSchema,
  }),
  z.object({
    type: z.literal("incident.recorded"),
    incident: IncidentEventSchema,
  }),
  z.object({
    type: z.literal("rig.input_nav"),
    rigId: z.string().min(1),
    action: z.enum(["up", "down", "left", "right", "confirm", "back", "menu"]),
    source: z.string().optional(),
    timestampMs: z.number().nonnegative(),
  }),
]);
export type LiveBroadcastMessage = z.infer<typeof LiveBroadcastMessageSchema>;
