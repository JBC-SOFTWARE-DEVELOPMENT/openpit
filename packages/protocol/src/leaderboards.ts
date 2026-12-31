/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { z } from "zod";
import { SimId } from "./sims.js";

export const LeaderboardOrientation = z.enum(["landscape", "portrait"]);
export type LeaderboardOrientation = z.infer<typeof LeaderboardOrientation>;

export const LeaderboardMode = z.enum([
  "hotlap",
  "traffic",
  "challenge",
  "league",
  "global_merged",
]);
export type LeaderboardMode = z.infer<typeof LeaderboardMode>;

export const LeaderboardConfigSchema = z.object({
  id: z.string().min(1),
  slug: z.string().min(1),
  title: z.string().min(1),
  subtitle: z.string().optional(),
  sim: SimId,
  trackSlug: z.string().nullable().optional(),
  carSlug: z.string().nullable().optional(),
  carClass: z.string().nullable().optional(),
  mode: LeaderboardMode,
  orientation: LeaderboardOrientation,
  maxRows: z.number().int().positive().default(15),
  includeGlobal: z.boolean().default(false),
  verifiedOnly: z.boolean().default(false),
  fixedSetupOnly: z.boolean().default(false),
  themeColor: z.string().optional(),
  accentColor: z.string().optional(),
  sponsorLogos: z.array(z.string()).default([]),
  rotationSeconds: z.number().int().positive().default(15),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type LeaderboardConfig = z.infer<typeof LeaderboardConfigSchema>;

export const LeaderboardEntrySchema = z.object({
  rank: z.number().int().positive(),
  driverPublicId: z.string().min(1),
  displayName: z.string().min(1),
  handle: z.string().min(1),
  passportId: z.string().nullable().optional(),
  venueSlug: z.string().nullable().optional(),
  isGlobal: z.boolean().default(false),
  sim: SimId,
  trackSlug: z.string().min(1),
  carSlug: z.string().min(1),
  lapTimeMs: z.number().int().positive().nullable().optional(),
  gapMs: z.number().int().nonnegative().nullable().optional(),
  score: z.number().int().nonnegative().nullable().optional(),
  sectorTimesMs: z.array(z.number().int().positive()).default([]),
  verifiedContent: z.boolean().default(false),
  fixedSetup: z.boolean().default(false),
  recordedAt: z.string(),
});
export type LeaderboardEntry = z.infer<typeof LeaderboardEntrySchema>;

export const LeaderboardViewSchema = z.object({
  config: LeaderboardConfigSchema,
  entries: z.array(LeaderboardEntrySchema),
  generatedAt: z.string(),
  totalEntries: z.number().int().nonnegative(),
});
export type LeaderboardView = z.infer<typeof LeaderboardViewSchema>;
