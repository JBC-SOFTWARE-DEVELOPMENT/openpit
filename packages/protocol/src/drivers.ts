/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { z } from "zod";

export const OrganizationSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  slug: z.string().min(1),
  contactEmail: z.string().email().nullable().optional(),
  notes: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Organization = z.infer<typeof OrganizationSchema>;

export const PublicDriverSchema = z
  .object({
    publicId: z.string().min(1),
    displayName: z.string().min(1),
    handle: z.string().min(1),
    passportId: z.string().min(1).nullable().optional(),
    organizationName: z.string().min(1).nullable().optional(),
  })
  .strict();
export type PublicDriver = z.infer<typeof PublicDriverSchema>;

export const VenueDriverSchema = z.object({
  id: z.string().min(1),
  publicId: z.string().min(1),
  displayName: z.string().min(1),
  handle: z.string().min(1),
  passportId: z.string().min(1).nullable().optional(),
  organizationId: z.string().min(1).nullable().optional(),
  organizationName: z.string().min(1).nullable().optional(),
  email: z.string().email().nullable().optional(),
  phone: z.string().nullable().optional(),
  waiverSignedAt: z.string().nullable().optional(),
  waiverVersion: z.string().nullable().optional(),
  waiverConsentText: z.string().nullable().optional(),
  tags: z.array(z.string()).default([]),
  isEventGuest: z.boolean().default(false),
  createdAt: z.string(),
  updatedAt: z.string().optional(),
});
export type VenueDriver = z.infer<typeof VenueDriverSchema>;

export const SignUpFormSchema = z.object({
  id: z.string().min(1),
  slug: z.string().min(1),
  title: z.string().min(1),
  description: z.string().optional(),
  waiverVersion: z.string().min(1),
  waiverConsentText: z.string().min(1),
  requireEmail: z.boolean().default(true),
  requirePhone: z.boolean().default(false),
  active: z.boolean().default(true),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type SignUpForm = z.infer<typeof SignUpFormSchema>;

export const WaiverSubmissionSchema = z.object({
  formSlug: z.string().min(1),
  displayName: z.string().min(1),
  handle: z.string().min(1).optional(),
  email: z.string().email().optional(),
  phone: z.string().optional(),
  organizationName: z.string().optional(),
  waiverVersion: z.string().min(1),
  waiverAccepted: z.literal(true),
  signatureName: z.string().min(1),
  signedAt: z.string().optional(),
});
export type WaiverSubmission = z.infer<typeof WaiverSubmissionSchema>;

export function toPublicDriver(
  driver: Pick<VenueDriver, "publicId" | "displayName" | "handle"> & {
    passportId?: string | null;
    organizationName?: string | null;
  },
): PublicDriver {
  return PublicDriverSchema.parse({
    publicId: driver.publicId,
    displayName: driver.displayName,
    handle: driver.handle,
    passportId: driver.passportId ?? null,
    organizationName: driver.organizationName ?? null,
  });
}
