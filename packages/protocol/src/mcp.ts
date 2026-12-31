/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { z } from "zod";
import { RigStatus } from "./common.js";
import { RigCheckStatus } from "./rigs.js";
import { SimId } from "./sims.js";

export const McpActionApprovalStatus = z.enum([
  "pending",
  "approved",
  "rejected",
  "expired",
]);
export type McpActionApprovalStatus = z.infer<typeof McpActionApprovalStatus>;

export const McpToolDefinitionSchema = z.object({
  name: z.string().min(1),
  description: z.string().min(1),
  requiresApproval: z.boolean().default(false),
  inputSchema: z.record(z.unknown()),
});
export type McpToolDefinition = z.infer<typeof McpToolDefinitionSchema>;

export const McpApprovalSchema = z.object({
  id: z.string().min(1),
  toolName: z.string().min(1),
  summary: z.string().min(1),
  args: z.record(z.unknown()),
  status: McpActionApprovalStatus,
  requestedBy: z.string().min(1),
  resolvedBy: z.string().nullable().optional(),
  reason: z.string().nullable().optional(),
  createdAt: z.string(),
  expiresAt: z.string(),
  resolvedAt: z.string().nullable().optional(),
});
export type McpApproval = z.infer<typeof McpApprovalSchema>;

export const McpAuditLogSchema = z.object({
  id: z.string().min(1),
  actor: z.string().min(1),
  toolName: z.string().min(1),
  argsSummary: z.record(z.unknown()),
  outcome: z.enum([
    "executed",
    "pending_approval",
    "approved",
    "rejected",
    "denied",
    "error",
  ]),
  approvalId: z.string().nullable().optional(),
  errorMessage: z.string().nullable().optional(),
  createdAt: z.string(),
});
export type McpAuditLog = z.infer<typeof McpAuditLogSchema>;

export const McpPublicRigSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    zone: z.string().min(1),
    number: z.number().int().positive(),
    status: RigStatus,
    activeSim: SimId.nullable().optional(),
    activeSessionId: z.string().nullable().optional(),
    activeDriverPublicId: z.string().nullable().optional(),
    lastCheckStatus: RigCheckStatus.nullable().optional(),
  })
  .strict();
export type McpPublicRig = z.infer<typeof McpPublicRigSchema>;

export const McpPublicDriverSchema = z
  .object({
    publicId: z.string().min(1),
    displayName: z.string().min(1),
    handle: z.string().min(1),
    passportId: z.string().min(1).nullable().optional(),
    organizationName: z.string().min(1).nullable().optional(),
  })
  .strict();
export type McpPublicDriver = z.infer<typeof McpPublicDriverSchema>;
