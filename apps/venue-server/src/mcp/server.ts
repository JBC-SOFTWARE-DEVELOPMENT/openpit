/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { AiActionApprovalRecord, AiAuditLogRecord } from "@openpit/database";
import {
  McpPublicDriverSchema,
  McpPublicRigSchema,
  SessionMode,
  SimId,
  toPublicDriver,
  type McpApproval,
  type McpToolDefinition,
} from "@openpit/protocol";
import { generateToken, hashToken } from "../auth/crypto.js";
import { AppError } from "../errors.js";
import type { LeagueService } from "../services/competitions.js";
import type { RigCoordinator } from "../services/rig-coordinator.js";
import { isForbiddenPiiOrSecretKey, redactPiiText } from "../services/webhooks.js";
import { SERVER_VERSION, type VenueServerRepos } from "../types.js";
import type { WsHub } from "../ws/hub.js";

export const MCP_PROTOCOL_VERSION = "2024-11-05";
export const APPROVAL_TTL_MS = 15 * 60 * 1000;

const redactString = redactPiiText;

export function redactAuditArgs(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  return redactValue(value) as Record<string, unknown>;
}

function redactValue(value: unknown): unknown {
  if (typeof value === "string") return redactString(value);
  if (value === null || value === undefined || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item) => redactValue(item));

  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (isForbiddenPiiOrSecretKey(key)) {
      continue;
    }
    out[key] = redactValue(val);
  }
  return out;
}

export function toSafeApprovalResponse(record: AiActionApprovalRecord): Omit<
  AiActionApprovalRecord,
  "confirmationTokenHash"
> {
  const { confirmationTokenHash: _hash, ...rest } = record;
  return {
    ...rest,
    args: redactAuditArgs(rest.args),
    impactSummary: redactString(rest.impactSummary),
    result: rest.result ? redactAuditArgs(rest.result) : null,
  };
}

export function toMcpApprovalBroadcastDto(
  record: AiActionApprovalRecord,
  requestedBy = "mcp",
): McpApproval {
  const createdMs = Date.parse(record.requestedAt);
  const expiresAt = new Date(
    (Number.isFinite(createdMs) ? createdMs : Date.now()) + APPROVAL_TTL_MS,
  ).toISOString();
  return {
    id: record.id,
    toolName: record.toolName,
    summary: redactString(record.impactSummary),
    args: redactAuditArgs(record.args),
    status: record.status === "executed" ? "approved" : record.status,
    requestedBy,
    resolvedBy: record.resolvedBy,
    reason:
      record.result && typeof record.result.reason === "string"
        ? redactString(record.result.reason)
        : null,
    createdAt: record.requestedAt,
    expiresAt,
    resolvedAt: record.resolvedAt,
  };
}

function constantTimeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length || a.length % 2 !== 0) return false;
  try {
    return timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
  } catch {
    return false;
  }
}

export const MCP_TOOL_DEFINITIONS: McpToolDefinition[] = [
  {
    name: "list_rigs",
    description: "List venue rigs with public operational status (zero PII, no IP/hardware details).",
    requiresApproval: false,
    inputSchema: {
      type: "object",
      properties: {
        zone: { type: "string", description: "Optional zone filter" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_venue_summary",
    description: "Get high-level venue status counts, active sessions, and pending AI approvals.",
    requiresApproval: false,
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "list_leaderboards",
    description: "List configured leaderboards or fetch zero-PII standings for a specific slug.",
    requiresApproval: false,
    inputSchema: {
      type: "object",
      properties: {
        slug: { type: "string" },
        sim: { type: "string" },
        trackSlug: { type: "string" },
        carSlug: { type: "string" },
        maxRows: { type: "integer", minimum: 1, maximum: 200 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "list_drivers_public",
    description: "List public non-PII driver profiles (publicId, displayName, handle, passportId, organizationName).",
    requiresApproval: false,
    inputSchema: {
      type: "object",
      properties: {
        search: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 200 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "start_session",
    description: "Launch a sim session on one or more rigs.",
    requiresApproval: false,
    inputSchema: {
      type: "object",
      required: ["rigIds", "sim", "trackSlug", "carSlug"],
      properties: {
        rigIds: { type: "array", items: { type: "string" }, minItems: 1 },
        sim: { type: "string" },
        trackSlug: { type: "string" },
        carSlug: { type: "string" },
        mode: { type: "string" },
        durationMinutes: { type: "integer", minimum: 1, maximum: 480 },
        driverPublicId: { type: "string" },
        startClockWhenReady: { type: "boolean" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "extend_session",
    description: "Extend the active session clock on a rig.",
    requiresApproval: false,
    inputSchema: {
      type: "object",
      required: ["rigId", "addSeconds"],
      properties: {
        rigId: { type: "string" },
        addSeconds: { type: "integer", minimum: 1, maximum: 86_400 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "league_next_step",
    description: "Advance a league round to its next stage.",
    requiresApproval: false,
    inputSchema: {
      type: "object",
      required: ["leagueId"],
      properties: {
        leagueId: { type: "string" },
        roundId: { type: "string" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "end_session",
    description: "End the active session on a rig (requires human approval in out_of_band mode or confirmationToken in in_band mode).",
    requiresApproval: true,
    inputSchema: {
      type: "object",
      required: ["rigId"],
      properties: {
        rigId: { type: "string" },
        reason: { type: "string" },
        showScoreCard: { type: "boolean" },
        confirmationToken: { type: "string" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "stop_all_rigs",
    description: "Stop all active rigs across the venue (requires human approval in out_of_band mode or confirmationToken in in_band mode).",
    requiresApproval: true,
    inputSchema: {
      type: "object",
      properties: {
        reason: { type: "string" },
        showScoreCard: { type: "boolean" },
        confirmationToken: { type: "string" },
      },
      additionalProperties: false,
    },
  },
];

const ListRigsArgsSchema = z.object({
  zone: z.string().trim().min(1).optional(),
});

const ListLeaderboardsArgsSchema = z.object({
  slug: z.string().trim().min(1).optional(),
  sim: SimId.optional(),
  trackSlug: z.string().trim().min(1).optional(),
  carSlug: z.string().trim().min(1).optional(),
  maxRows: z.number().int().min(1).max(200).optional(),
});

const ListDriversPublicArgsSchema = z.object({
  search: z.string().trim().optional(),
  limit: z.number().int().min(1).max(200).default(50),
});

const StartSessionArgsSchema = z.object({
  rigIds: z.array(z.string().trim().min(1)).min(1),
  sim: SimId,
  trackSlug: z.string().trim().min(1),
  carSlug: z.string().trim().min(1),
  mode: SessionMode.default("hotlap"),
  durationMinutes: z.number().int().positive().max(480).default(15),
  driverPublicId: z.string().trim().min(1).optional(),
  startClockWhenReady: z.boolean().default(true),
});

const ExtendSessionArgsSchema = z.object({
  rigId: z.string().trim().min(1),
  addSeconds: z.number().int().positive().max(86_400),
});

const LeagueNextStepArgsSchema = z.object({
  leagueId: z.string().trim().min(1),
  roundId: z.string().trim().min(1).optional(),
});

const EndSessionArgsSchema = z.object({
  rigId: z.string().trim().min(1),
  reason: z.string().trim().max(200).default("ended_by_mcp"),
  showScoreCard: z.boolean().default(true),
  confirmationToken: z.string().min(1).optional(),
});

const StopAllRigsArgsSchema = z.object({
  reason: z.string().trim().max(200).default("stopped_by_mcp"),
  showScoreCard: z.boolean().default(true),
  confirmationToken: z.string().min(1).optional(),
});

const JsonRpcRequestSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number(), z.null()]).optional(),
  method: z.string().min(1),
  params: z.record(z.unknown()).optional(),
});

export interface McpServerDeps {
  repos: Pick<
    VenueServerRepos,
    "venue" | "rigs" | "drivers" | "sessions" | "leaderboards" | "competitions" | "audit"
  >;
  coordinator: RigCoordinator;
  leagues: LeagueService;
  wsHub: WsHub;
  now?: () => number;
}

export interface McpHttpResponse {
  statusCode: number;
  body?: Record<string, unknown>;
}

function inferRigNumber(id: string, sortOrder: number): number {
  if (sortOrder > 0) return sortOrder;
  const match = /(\d+)$/.exec(id);
  if (match) {
    const parsed = Number.parseInt(match[1]!, 10);
    if (Number.isInteger(parsed) && parsed > 0) return parsed;
  }
  return 1;
}

function toolOk(id: string | number | null, payload: Record<string, unknown>): McpHttpResponse {
  return {
    statusCode: 200,
    body: {
      jsonrpc: "2.0",
      id,
      result: {
        content: [{ type: "text", text: JSON.stringify(payload) }],
        structuredContent: payload,
        isError: false,
      },
    },
  };
}

function toolErr(
  id: string | number | null,
  error: string,
  code = "TOOL_ERROR",
): McpHttpResponse {
  const payload = { error: redactString(error), code };
  return {
    statusCode: 200,
    body: {
      jsonrpc: "2.0",
      id,
      result: {
        content: [{ type: "text", text: JSON.stringify(payload) }],
        structuredContent: payload,
        isError: true,
      },
    },
  };
}

function rpcErr(
  id: string | number | null,
  code: number,
  message: string,
): McpHttpResponse {
  return {
    statusCode: 200,
    body: {
      jsonrpc: "2.0",
      id,
      error: { code, message: redactString(message) },
    },
  };
}

export class VenueMcpServer {
  private readonly repos: McpServerDeps["repos"];
  private readonly coordinator: RigCoordinator;
  private readonly leagues: LeagueService;
  private readonly wsHub: WsHub;
  private readonly now: () => number;

  constructor(deps: McpServerDeps) {
    this.repos = deps.repos;
    this.coordinator = deps.coordinator;
    this.leagues = deps.leagues;
    this.wsHub = deps.wsHub;
    this.now = deps.now ?? Date.now;
  }

  private nowIso(): string {
    return new Date(this.now()).toISOString();
  }

  private isExpired(record: AiActionApprovalRecord): boolean {
    const requestedMs = Date.parse(record.requestedAt);
    if (!Number.isFinite(requestedMs)) return false;
    return this.now() - requestedMs > APPROVAL_TTL_MS;
  }

  private writeAudit(
    actor: string,
    toolName: string,
    rawArgs: Record<string, unknown>,
    outcome: string,
    approvalId: string | null = null,
  ): AiAuditLogRecord {
    return this.repos.audit.appendLog({
      actor,
      toolName,
      argsRedacted: redactAuditArgs(rawArgs),
      outcome,
      approvalId,
      createdAt: this.nowIso(),
    });
  }

  private executeDestructiveAction(
    toolName: "end_session" | "stop_all_rigs",
    args: Record<string, unknown>,
  ): Record<string, unknown> {
    if (toolName === "end_session") {
      const parsed = EndSessionArgsSchema.parse(args);
      const result = this.coordinator.endSession(
        parsed.rigId,
        parsed.reason,
        parsed.showScoreCard,
      );
      return {
        rigId: result.rig.id,
        status: result.rig.status,
        sessionId: result.session?.id ?? null,
        sessionStatus: result.session?.status ?? null,
      };
    }

    const parsed = StopAllRigsArgsSchema.parse(args);
    const activeRigs = this.repos.rigs
      .listRigs()
      .filter(
        (r) =>
          r.status === "waiting_start" ||
          r.status === "running" ||
          r.status === "paused" ||
          r.status === "demo" ||
          r.activeSessionId !== null,
      );
    const stoppedRigIds: string[] = [];
    for (const rig of activeRigs) {
      this.coordinator.endSession(rig.id, parsed.reason, parsed.showScoreCard);
      stoppedRigIds.push(rig.id);
    }
    return {
      stoppedRigIds,
      count: stoppedRigIds.length,
    };
  }

  private assertDestructivePreconditions(
    toolName: "end_session" | "stop_all_rigs",
    args: Record<string, unknown>,
  ): void {
    if (toolName === "end_session") {
      const parsed = EndSessionArgsSchema.parse(args);
      const rig = this.repos.rigs.getRigById(parsed.rigId);
      if (!rig) {
        throw new AppError("RIG_NOT_FOUND", `Rig ${parsed.rigId} not found`, 404);
      }
      return;
    }
    StopAllRigsArgsSchema.parse(args);
  }

  private runApprovedDestructiveAction(
    approvalId: string,
    toolName: "end_session" | "stop_all_rigs",
    storedArgs: Record<string, unknown>,
    actor: string,
    broadcastRequestedBy: string,
  ):
    | { ok: true; executed: AiActionApprovalRecord; result: Record<string, unknown> }
    | { ok: false; executed: AiActionApprovalRecord; error: unknown; message: string; code: string } {
    try {
      const result = redactAuditArgs(this.executeDestructiveAction(toolName, storedArgs));
      const executed = this.repos.audit.resolveApproval(approvalId, {
        status: "executed",
        resolvedBy: actor,
        result,
        resolvedAt: this.nowIso(),
      })!;
      this.writeAudit(actor, toolName, storedArgs, "executed", executed.id);
      this.wsHub.broadcastLive({
        type: "ai.approval_resolved",
        approval: toMcpApprovalBroadcastDto(executed, broadcastRequestedBy),
      });
      return { ok: true, executed, result };
    } catch (err) {
      const message = redactString(err instanceof Error ? err.message : String(err));
      const code = err instanceof AppError ? err.code : "TOOL_ERROR";
      const failureResult = { ok: false, error: message, code };
      // AuditRepository enforces approved -> executed only; record failure details and
      // emit an immutable error audit entry rather than leaving the row stuck in approved.
      const executed = this.repos.audit.resolveApproval(approvalId, {
        status: "executed",
        resolvedBy: actor,
        result: failureResult,
        resolvedAt: this.nowIso(),
      })!;
      this.writeAudit(actor, toolName, storedArgs, "error", executed.id);
      this.wsHub.broadcastLive({
        type: "ai.approval_resolved",
        approval: toMcpApprovalBroadcastDto(executed, broadcastRequestedBy),
      });
      return { ok: false, executed, error: err, message, code };
    }
  }

  approveAction(
    approvalId: string,
    staffActor: string,
  ): {
    approval: ReturnType<typeof toSafeApprovalResponse>;
    result: Record<string, unknown>;
  } {
    const existing = this.repos.audit.getApprovalById(approvalId);
    if (!existing) {
      throw new AppError("APPROVAL_NOT_FOUND", `Approval ${approvalId} not found`, 404);
    }
    if (existing.status !== "pending") {
      throw new AppError(
        "APPROVAL_ALREADY_RESOLVED",
        `Approval ${approvalId} is already ${existing.status}`,
        409,
      );
    }
    if (this.isExpired(existing)) {
      const expired = this.repos.audit.resolveApproval(approvalId, {
        status: "expired",
        resolvedBy: staffActor,
        resolvedAt: this.nowIso(),
      });
      if (expired) {
        this.wsHub.broadcastLive({
          type: "ai.approval_resolved",
          approval: toMcpApprovalBroadcastDto(expired, "mcp"),
        });
      }
      throw new AppError("APPROVAL_EXPIRED", `Approval ${approvalId} has expired`, 410);
    }

    if (existing.toolName !== "end_session" && existing.toolName !== "stop_all_rigs") {
      throw new AppError("UNSUPPORTED_TOOL", `Unsupported approval tool ${existing.toolName}`, 400);
    }

    // Validate preconditions (e.g. target rig exists) BEFORE transitioning to approved.
    try {
      this.assertDestructivePreconditions(existing.toolName, existing.args);
    } catch (err) {
      this.writeAudit(staffActor, existing.toolName, existing.args, "error", existing.id);
      throw err;
    }

    const approved = this.repos.audit.resolveApproval(approvalId, {
      status: "approved",
      resolvedBy: staffActor,
      resolvedAt: this.nowIso(),
    });
    if (!approved) {
      throw new AppError(
        "APPROVAL_ALREADY_RESOLVED",
        `Approval ${approvalId} could not be transitioned`,
        409,
      );
    }

    const outcome = this.runApprovedDestructiveAction(
      approvalId,
      existing.toolName,
      existing.args,
      staffActor,
      "mcp",
    );
    if (!outcome.ok) {
      throw outcome.error;
    }

    return {
      approval: toSafeApprovalResponse(outcome.executed),
      result: outcome.result,
    };
  }

  rejectAction(
    approvalId: string,
    staffActor: string,
    reason?: string,
  ): { approval: ReturnType<typeof toSafeApprovalResponse> } {
    const existing = this.repos.audit.getApprovalById(approvalId);
    if (!existing) {
      throw new AppError("APPROVAL_NOT_FOUND", `Approval ${approvalId} not found`, 404);
    }
    if (existing.status !== "pending") {
      throw new AppError(
        "APPROVAL_ALREADY_RESOLVED",
        `Approval ${approvalId} is already ${existing.status}`,
        409,
      );
    }

    const safeReason = reason ? redactString(reason) : null;
    const rejected = this.repos.audit.resolveApproval(approvalId, {
      status: "rejected",
      resolvedBy: staffActor,
      result: safeReason ? { reason: safeReason } : null,
      resolvedAt: this.nowIso(),
    });
    if (!rejected) {
      throw new AppError(
        "APPROVAL_ALREADY_RESOLVED",
        `Approval ${approvalId} could not be rejected`,
        409,
      );
    }

    this.writeAudit(staffActor, existing.toolName, existing.args, "rejected", rejected.id);
    this.wsHub.broadcastLive({
      type: "ai.approval_resolved",
      approval: toMcpApprovalBroadcastDto(rejected, "mcp"),
    });

    return { approval: toSafeApprovalResponse(rejected) };
  }

  private hasMismatchedConfirmationArgs(
    toolName: "end_session" | "stop_all_rigs",
    rawArgs: Record<string, unknown>,
    pendingArgs: Record<string, unknown>,
  ): boolean {
    if (toolName === "end_session" && rawArgs.rigId !== undefined) {
      if (typeof rawArgs.rigId !== "string" || rawArgs.rigId.trim() !== pendingArgs.rigId) {
        return true;
      }
    }
    if (rawArgs.reason !== undefined) {
      if (typeof rawArgs.reason !== "string" || redactString(rawArgs.reason.trim()) !== pendingArgs.reason) {
        return true;
      }
    }
    if (rawArgs.showScoreCard !== undefined && rawArgs.showScoreCard !== pendingArgs.showScoreCard) {
      return true;
    }
    return false;
  }

  private handleDestructiveToolCall(
    id: string | number | null,
    actor: string,
    toolName: "end_session" | "stop_all_rigs",
    rawArgs: Record<string, unknown>,
  ): McpHttpResponse {
    const mode = this.repos.venue.getSettings().mcpApprovalMode;
    const confirmationToken =
      typeof rawArgs.confirmationToken === "string" && rawArgs.confirmationToken.length > 0
        ? rawArgs.confirmationToken
        : undefined;

    if (mode === "in_band" && confirmationToken) {
      const candidateHash = hashToken(confirmationToken);
      const pending = this.repos.audit
        .listApprovals("pending")
        .find(
          (row) =>
            row.toolName === toolName &&
            row.confirmationTokenHash !== null &&
            constantTimeHexEqual(row.confirmationTokenHash, candidateHash),
        );

      if (!pending || this.isExpired(pending)) {
        if (pending && this.isExpired(pending)) {
          this.repos.audit.resolveApproval(pending.id, {
            status: "expired",
            resolvedBy: actor,
            resolvedAt: this.nowIso(),
          });
        }
        this.writeAudit(actor, toolName, rawArgs, "denied");
        return toolErr(id, "Invalid or expired confirmation token", "INVALID_CONFIRMATION_TOKEN");
      }

      if (this.hasMismatchedConfirmationArgs(toolName, rawArgs, pending.args)) {
        this.writeAudit(actor, toolName, rawArgs, "denied", pending.id);
        return toolErr(
          id,
          "Confirmation call arguments conflict with pending approval",
          "CONFIRMATION_ARGS_MISMATCH",
        );
      }

      try {
        this.assertDestructivePreconditions(toolName, pending.args);
      } catch (err) {
        const message = redactString(err instanceof Error ? err.message : String(err));
        const code = err instanceof AppError ? err.code : "TOOL_ERROR";
        this.writeAudit(actor, toolName, pending.args, "error", pending.id);
        return toolErr(id, message, code);
      }

      const approved = this.repos.audit.resolveApproval(pending.id, {
        status: "approved",
        resolvedBy: actor,
        resolvedAt: this.nowIso(),
      });
      if (!approved) {
        this.writeAudit(actor, toolName, pending.args, "denied", pending.id);
        return toolErr(id, "Confirmation token already consumed", "CONFIRMATION_ALREADY_USED");
      }

      const outcome = this.runApprovedDestructiveAction(
        pending.id,
        toolName,
        pending.args,
        actor,
        actor,
      );
      if (!outcome.ok) {
        return toolErr(id, outcome.message, outcome.code);
      }
      return toolOk(id, {
        status: "executed",
        approvalId: outcome.executed.id,
        result: outcome.result,
      });
    }

    let cleanArgs: Record<string, unknown>;
    let impactSummary: string;

    if (toolName === "end_session") {
      const parsed = EndSessionArgsSchema.parse(rawArgs);
      const rig = this.repos.rigs.getRigById(parsed.rigId);
      if (!rig) {
        this.writeAudit(actor, toolName, rawArgs, "error");
        return toolErr(id, `Rig ${parsed.rigId} not found`, "RIG_NOT_FOUND");
      }
      cleanArgs = {
        rigId: parsed.rigId,
        reason: redactString(parsed.reason),
        showScoreCard: parsed.showScoreCard,
      };
      impactSummary = rig.activeSessionId
        ? `End active session on rig ${rig.name} (${rig.id})`
        : `End session on rig ${rig.name} (${rig.id}) (currently ${rig.status})`;
    } else {
      const parsed = StopAllRigsArgsSchema.parse(rawArgs);
      cleanArgs = {
        reason: redactString(parsed.reason),
        showScoreCard: parsed.showScoreCard,
      };
      const activeIds = this.repos.rigs
        .listRigs()
        .filter(
          (r) =>
            r.status === "waiting_start" ||
            r.status === "running" ||
            r.status === "paused" ||
            r.status === "demo" ||
            r.activeSessionId !== null,
        )
        .map((r) => r.id);
      impactSummary =
        activeIds.length > 0
          ? `Stop all active rigs (${activeIds.length}: ${activeIds.join(", ")})`
          : "Stop all active rigs (0 currently active)";
    }

    if (mode === "in_band") {
      const rawToken = `mcp_confirm_${generateToken(24)}`;
      const approval = this.repos.audit.createApproval({
        toolName,
        args: redactAuditArgs(cleanArgs),
        impactSummary: redactString(impactSummary),
        confirmationTokenHash: hashToken(rawToken),
        requestedAt: this.nowIso(),
      });
      this.writeAudit(actor, toolName, cleanArgs, "pending_approval", approval.id);
      return toolOk(id, {
        status: "confirmation_required",
        approvalId: approval.id,
        confirmationToken: rawToken,
        impactSummary: approval.impactSummary,
      });
    }

    // Default: out_of_band human approval via /admin or /kiosk.
    const approval = this.repos.audit.createApproval({
      toolName,
      args: redactAuditArgs(cleanArgs),
      impactSummary: redactString(impactSummary),
      confirmationTokenHash: null,
      requestedAt: this.nowIso(),
    });
    this.writeAudit(actor, toolName, cleanArgs, "pending_approval", approval.id);
    this.wsHub.broadcastLive({
      type: "ai.approval_requested",
      approval: toMcpApprovalBroadcastDto(approval, actor),
    });
    return toolOk(id, {
      status: "pending_approval",
      approvalId: approval.id,
      impactSummary: approval.impactSummary,
    });
  }

  handleRequest(rawBody: unknown, actor: string): McpHttpResponse {
    const parsedReq = JsonRpcRequestSchema.safeParse(rawBody);
    if (!parsedReq.success) {
      return rpcErr(null, -32600, "Invalid JSON-RPC 2.0 request");
    }

    const req = parsedReq.data;
    const isNotification = req.id === undefined || req.method.startsWith("notifications/");
    const id = req.id ?? null;

    if (req.method === "notifications/initialized" || isNotification) {
      return { statusCode: 204 };
    }

    switch (req.method) {
      case "initialize": {
        return {
          statusCode: 200,
          body: {
            jsonrpc: "2.0",
            id,
            result: {
              protocolVersion: MCP_PROTOCOL_VERSION,
              capabilities: {
                tools: { listChanged: false },
              },
              serverInfo: {
                name: "openpit-venue-mcp",
                version: SERVER_VERSION,
              },
            },
          },
        };
      }

      case "tools/list": {
        return {
          statusCode: 200,
          body: {
            jsonrpc: "2.0",
            id,
            result: {
              tools: MCP_TOOL_DEFINITIONS,
            },
          },
        };
      }

      case "tools/call": {
        const params = req.params ?? {};
        const toolName = typeof params.name === "string" ? params.name : "";
        const rawArgs =
          params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments)
            ? (params.arguments as Record<string, unknown>)
            : {};

        try {
          switch (toolName) {
            case "list_rigs": {
              const args = ListRigsArgsSchema.parse(rawArgs);
              const rigs = this.repos.rigs.listRigs(args.zone).map((rig) =>
                McpPublicRigSchema.parse({
                  id: rig.id,
                  name: rig.name,
                  zone: rig.zone,
                  number: inferRigNumber(rig.id, rig.sortOrder),
                  status: rig.status,
                  activeSim: rig.activeSim,
                  activeSessionId: rig.activeSessionId,
                  activeDriverPublicId: this.coordinator.getDriverPublicId(rig.activeDriverId),
                  lastCheckStatus: rig.rigCheckStatus,
                }),
              );
              this.writeAudit(actor, toolName, rawArgs, "executed");
              return toolOk(id, { rigs });
            }

            case "get_venue_summary": {
              const settings = this.repos.venue.getSettings();
              const rigs = this.repos.rigs.listRigs();
              const counts = {
                total: rigs.length,
                online: rigs.filter((r) => r.status !== "offline").length,
                running: rigs.filter((r) => r.status === "running").length,
                idle: rigs.filter((r) => r.status === "idle").length,
                waitingStart: rigs.filter((r) => r.status === "waiting_start").length,
                paused: rigs.filter((r) => r.status === "paused").length,
                demo: rigs.filter((r) => r.status === "demo").length,
                offline: rigs.filter((r) => r.status === "offline").length,
              };
              const activeSessions = this.repos.sessions
                .listSessions()
                .filter((s) => s.status === "running" || s.status === "waiting_start" || s.status === "paused")
                .length;
              const activeLeagues = this.repos.competitions.listLeagues("active").length;
              const activeChallenges = this.repos.competitions.listChallenges("active").length;
              const pendingApprovals = this.repos.audit.listApprovals("pending").length;

              this.writeAudit(actor, toolName, rawArgs, "executed");
              return toolOk(id, {
                venue: {
                  name: settings.name,
                  slug: settings.slug,
                  theme: settings.theme,
                  rigLauncherPolicy: settings.rigLauncherPolicy,
                  mcpApprovalMode: settings.mcpApprovalMode,
                  timezone: settings.timezone,
                },
                rigs: counts,
                activeSessions,
                activeLeagues,
                activeChallenges,
                pendingApprovals,
              });
            }

            case "list_leaderboards": {
              const args = ListLeaderboardsArgsSchema.parse(rawArgs);
              if (args.slug) {
                const board = this.repos.leaderboards.getBoardBySlug(args.slug);
                if (!board) {
                  this.writeAudit(actor, toolName, rawArgs, "error");
                  return toolErr(id, `Leaderboard "${args.slug}" not found`, "BOARD_NOT_FOUND");
                }
                const entries = this.repos.leaderboards
                  .queryLeaderboard(board, {
                    sim: args.sim,
                    trackSlug: args.trackSlug,
                    carSlug: args.carSlug,
                    maxRows: args.maxRows,
                  })
                  .map((e) => ({
                    rank: e.rank,
                    driverPublicId: e.driverPublicId,
                    displayName: e.displayName,
                    driverHandle: e.driverHandle,
                    passportId: e.passportId,
                    organizationName: e.organizationName,
                    isGlobal: e.isGlobal,
                    venueSlug: e.venueSlug,
                    venueName: e.venueName,
                    sim: e.sim,
                    trackSlug: e.trackSlug,
                    carSlug: e.carSlug,
                    carClass: e.carClass,
                    lapTimeMs: e.lapTimeMs,
                    gapMs: e.gapMs,
                    sectorTimesMs: e.sectorTimesMs,
                    score: e.score,
                    maxCombo: e.maxCombo,
                    topSpeedKmh: e.topSpeedKmh,
                    verifiedContent: e.verifiedContent,
                    fixedSetup: e.fixedSetup,
                    recordedAt: e.recordedAt,
                  }));
                this.writeAudit(actor, toolName, rawArgs, "executed");
                return toolOk(id, {
                  leaderboard: {
                    id: board.id,
                    slug: board.slug,
                    title: board.title,
                    mode: board.mode,
                    orientation: board.orientation,
                    includeGlobalTimes: board.includeGlobalTimes,
                    maxRows: board.maxRows,
                  },
                  entries,
                });
              }

              const boards = this.repos.leaderboards.listBoards().map((b) => ({
                id: b.id,
                slug: b.slug,
                title: b.title,
                mode: b.mode,
                orientation: b.orientation,
                includeGlobalTimes: b.includeGlobalTimes,
                maxRows: b.maxRows,
                filters: b.filters,
              }));
              this.writeAudit(actor, toolName, rawArgs, "executed");
              return toolOk(id, { leaderboards: boards });
            }

            case "list_drivers_public": {
              const args = ListDriversPublicArgsSchema.parse(rawArgs);
              const drivers = this.repos.drivers
                .listPublicDrivers({ search: args.search })
                .slice(0, args.limit)
                .map((d) => McpPublicDriverSchema.parse(toPublicDriver(d)));
              this.writeAudit(actor, toolName, rawArgs, "executed");
              return toolOk(id, { drivers });
            }

            case "start_session": {
              const args = StartSessionArgsSchema.parse(rawArgs);
              let driverId: string | null = null;
              if (args.driverPublicId) {
                const drv = this.repos.drivers.getDriverByPublicId(args.driverPublicId);
                if (!drv) {
                  this.writeAudit(actor, toolName, rawArgs, "error");
                  return toolErr(
                    id,
                    `Driver with publicId ${args.driverPublicId} not found`,
                    "DRIVER_NOT_FOUND",
                  );
                }
                driverId = drv.id;
              }

              const launched = this.coordinator.launchSession({
                mode: args.mode,
                sim: args.sim,
                trackSlug: args.trackSlug,
                carSlug: args.carSlug,
                durationMinutes: args.durationMinutes,
                startClockWhenReady: args.startClockWhenReady,
                source: "staff",
                rigAssignments: args.rigIds.map((rigId, index) => ({
                  rigId,
                  driverId: index === 0 ? driverId : null,
                  carSlug: args.carSlug,
                })),
              });
              this.writeAudit(actor, toolName, rawArgs, "executed");
              return toolOk(id, {
                sessionId: launched.session.id,
                status: launched.session.status,
                sim: launched.session.sim,
                trackSlug: launched.session.trackSlug,
                carSlug: launched.session.carSlug,
                mode: launched.session.mode,
                durationMinutes: launched.session.durationMinutes,
                rigIds: launched.rigs.map((r) => r.id),
                autoStartDeadlineAt: launched.autoStartDeadlineAt,
              });
            }

            case "extend_session": {
              const args = ExtendSessionArgsSchema.parse(rawArgs);
              const updated = this.coordinator.extendSession(args.rigId, args.addSeconds);
              this.writeAudit(actor, toolName, rawArgs, "executed");
              return toolOk(id, {
                rigId: updated.id,
                status: updated.status,
                clockEndsAt: updated.clockEndsAt,
                remainingMsOnPause: updated.remainingMsOnPause,
                addedSeconds: args.addSeconds,
              });
            }

            case "league_next_step": {
              const args = LeagueNextStepArgsSchema.parse(rawArgs);
              let roundId = args.roundId;
              if (!roundId) {
                const { rounds } = this.leagues.getLeague(args.leagueId);
                const nextRound = rounds
                  .filter((r) => r.stage !== "complete")
                  .sort((a, b) => a.roundNumber - b.roundNumber)[0];
                if (!nextRound) {
                  this.writeAudit(actor, toolName, rawArgs, "error");
                  return toolErr(
                    id,
                    `League ${args.leagueId} has no incomplete rounds`,
                    "NO_ACTIVE_ROUND",
                  );
                }
                roundId = nextRound.id;
              }
              const updated = this.leagues.advanceRoundStage(roundId, args.leagueId);
              this.writeAudit(actor, toolName, rawArgs, "executed");
              return toolOk(id, {
                leagueId: updated.leagueId,
                roundId: updated.id,
                roundNumber: updated.roundNumber,
                name: updated.name,
                stage: updated.stage,
                startedAt: updated.startedAt,
                completedAt: updated.completedAt,
              });
            }

            case "end_session":
            case "stop_all_rigs": {
              return this.handleDestructiveToolCall(id, actor, toolName, rawArgs);
            }

            default: {
              this.writeAudit(actor, toolName || "unknown", rawArgs, "denied");
              return rpcErr(id, -32602, `Unknown tool: ${toolName}`);
            }
          }
        } catch (err) {
          this.writeAudit(actor, toolName, rawArgs, "error");
          if (err instanceof AppError) {
            return toolErr(id, err.message, err.code);
          }
          if (err instanceof z.ZodError) {
            return toolErr(id, "Invalid tool arguments", "VALIDATION_ERROR");
          }
          return toolErr(
            id,
            err instanceof Error ? err.message : "Tool execution failed",
            "TOOL_ERROR",
          );
        }
      }

      default: {
        return rpcErr(id, -32601, `Method not found: ${req.method}`);
      }
    }
  }
}
