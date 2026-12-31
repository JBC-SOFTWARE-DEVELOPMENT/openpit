/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { z } from "zod";
import { SimId } from "./sims.js";

export const LeagueFormat = z.enum([
  "classic",
  "sprint_feature",
  "double_header",
  "heats_mains",
  "custom",
]);
export type LeagueFormat = z.infer<typeof LeagueFormat>;

export const ChallengeSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  slug: z.string().min(1),
  description: z.string().optional(),
  sim: SimId,
  trackSlug: z.string().min(1),
  carSlug: z.string().min(1),
  carClass: z.string().optional(),
  targetLapMs: z.number().int().positive().nullable().optional(),
  fixedSetup: z.boolean().default(false),
  assistsAllowed: z.boolean().default(true),
  startsAt: z.string(),
  endsAt: z.string(),
  active: z.boolean().default(true),
  leaderboardId: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Challenge = z.infer<typeof ChallengeSchema>;

export const LeagueSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  slug: z.string().min(1),
  description: z.string().optional(),
  sim: SimId,
  format: LeagueFormat,
  carClass: z.string().optional(),
  fixedSetup: z.boolean().default(false),
  pointsTable: z.array(z.number().int().nonnegative()),
  dropWeeks: z.number().int().nonnegative().default(0),
  status: z.enum(["draft", "registration", "active", "completed", "archived"]),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type League = z.infer<typeof LeagueSchema>;

export const LeagueEntrySchema = z.object({
  id: z.string().min(1),
  leagueId: z.string().min(1),
  driverId: z.string().min(1),
  driverPublicId: z.string().min(1),
  displayName: z.string().min(1),
  teamName: z.string().optional(),
  carNumber: z.string().optional(),
  carSlug: z.string().optional(),
  status: z.enum(["registered", "confirmed", "withdrawn"]),
  createdAt: z.string(),
});
export type LeagueEntry = z.infer<typeof LeagueEntrySchema>;

export const LeagueRoundSchema = z.object({
  id: z.string().min(1),
  leagueId: z.string().min(1),
  roundNumber: z.number().int().positive(),
  name: z.string().min(1),
  trackSlug: z.string().min(1),
  carSlug: z.string().optional(),
  format: LeagueFormat.optional(),
  scheduledAt: z.string().nullable().optional(),
  status: z.enum(["scheduled", "active", "completed", "cancelled"]),
  sessionIds: z.array(z.string()).default([]),
  createdAt: z.string(),
});
export type LeagueRound = z.infer<typeof LeagueRoundSchema>;

export const LeagueResultSchema = z.object({
  id: z.string().min(1),
  roundId: z.string().min(1),
  leagueId: z.string().min(1),
  entryId: z.string().min(1),
  driverPublicId: z.string().min(1),
  displayName: z.string().min(1),
  heatGroup: z.string().nullable().optional(),
  position: z.number().int().positive(),
  fastestLapMs: z.number().int().positive().nullable().optional(),
  lapsCompleted: z.number().int().nonnegative(),
  points: z.number().int().nonnegative(),
  status: z.enum(["finished", "dnf", "dsq", "dns"]),
  createdAt: z.string(),
});
export type LeagueResult = z.infer<typeof LeagueResultSchema>;
