/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { z } from "zod";
import { SimId } from "./sims.js";

export const HubLapSubmissionSchema = z
  .object({
    eventId: z.string().min(1),
    version: z.number().int().positive(),
    venueSlug: z.string().min(1),
    lapId: z.string().min(1),
    driverPublicId: z.string().min(1),
    passportId: z.string().min(1).nullable().optional(),
    driverHandle: z.string().min(1),
    sim: SimId,
    trackSlug: z.string().min(1),
    carSlug: z.string().min(1),
    carClass: z.string().min(1).nullable().optional(),
    lapTimeMs: z.number().int().positive(),
    sectorTimesMs: z.array(z.number().int().positive()).default([]),
    isValid: z.boolean(),
    verifiedContent: z.boolean(),
    fixedSetup: z.boolean(),
    assistsUsed: z.array(z.string()).default([]),
    recordedAt: z.string(),
  })
  .strict();
export type HubLapSubmission = z.infer<typeof HubLapSubmissionSchema>;

export const HubLapRetractionSchema = z
  .object({
    eventId: z.string().min(1),
    version: z.number().int().positive(),
    venueSlug: z.string().min(1),
    lapId: z.string().min(1),
    reason: z.string().min(1),
    retractedAt: z.string(),
  })
  .strict();
export type HubLapRetraction = z.infer<typeof HubLapRetractionSchema>;

const HubOutboxEventBase = {
  id: z.string().min(1),
  peerId: z.string().min(1),
  eventId: z.string().min(1),
  status: z.enum(["pending", "in_flight", "delivered", "failed"]),
  attempts: z.number().int().nonnegative().default(0),
  nextAttemptAt: z.string(),
  lastError: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
};

export const HubOutboxEventSchema = z.discriminatedUnion("eventType", [
  z.object({
    ...HubOutboxEventBase,
    eventType: z.literal("lap.upsert"),
    payload: HubLapSubmissionSchema,
  }),
  z.object({
    ...HubOutboxEventBase,
    eventType: z.literal("lap.retract"),
    payload: HubLapRetractionSchema,
  }),
]);
export type HubOutboxEvent = z.infer<typeof HubOutboxEventSchema>;

export const HubVenueRegistrationSchema = z.object({
  venueSlug: z.string().min(1),
  name: z.string().min(1),
  city: z.string().optional(),
  country: z.string().optional(),
  websiteUrl: z.string().url().optional(),
  status: z.enum(["pending", "approved", "suspended"]).default("pending"),
  createdAt: z.string(),
});
export type HubVenueRegistration = z.infer<typeof HubVenueRegistrationSchema>;

export const InterVenueRoundSchema = z.object({
  roundNumber: z.number().int().positive(),
  name: z.string().min(1),
  startsAt: z.string(),
  endsAt: z.string(),
  frozenSnapshotAt: z.string().nullable().optional(),
});
export type InterVenueRound = z.infer<typeof InterVenueRoundSchema>;

export const InterVenueCompetitionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  slug: z.string().min(1),
  inviteCode: z.string().min(1),
  sim: SimId,
  trackSlug: z.string().min(1),
  carSlug: z.string().min(1),
  status: z.enum(["draft", "open", "frozen", "completed"]),
  rounds: z.array(InterVenueRoundSchema).default([]),
  createdAt: z.string(),
});
export type InterVenueCompetition = z.infer<typeof InterVenueCompetitionSchema>;

export const DriverPassportSchema = z.object({
  passportId: z.string().min(1),
  handle: z.string().min(1),
  displayName: z.string().min(1),
  homeVenueSlug: z.string().nullable().optional(),
  claimed: z.boolean().default(false),
  createdAt: z.string(),
});
export type DriverPassport = z.infer<typeof DriverPassportSchema>;
