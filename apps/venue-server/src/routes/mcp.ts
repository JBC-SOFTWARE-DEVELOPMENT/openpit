/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { ApprovalStatus } from "@openpit/database";
import { requireStaff } from "../auth/plugin.js";
import {
  redactAuditArgs,
  toSafeApprovalResponse,
  type VenueMcpServer,
} from "../mcp/server.js";
import { clampPagination } from "../services/leaderboard-events.js";
import type { VenueServerRepos } from "../types.js";

const RejectBodySchema = z.object({
  reason: z.string().trim().max(300).optional(),
});

async function requireMcpAuth(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const allowed =
    request.auth.kind === "admin" ||
    (request.auth.kind === "api_key" && request.auth.scope === "mcp");
  if (!allowed) {
    reply.code(401).send({ error: "MCP API key or admin session required" });
  }
}

function actorLabel(request: FastifyRequest): string {
  if (request.auth.kind === "admin") {
    return `admin:${request.auth.username ?? request.auth.id ?? "unknown"}`;
  }
  if (request.auth.kind === "kiosk") {
    return `kiosk:${request.auth.id ?? "unknown"}`;
  }
  return `api_key:${request.auth.id ?? "unknown"}`;
}

export function registerMcpRoutes(
  app: FastifyInstance,
  deps: {
    repos: Pick<VenueServerRepos, "audit">;
    mcp: VenueMcpServer;
  },
): void {
  const { repos, mcp } = deps;

  app.post("/mcp", { preHandler: requireMcpAuth }, async (request, reply) => {
    const res = mcp.handleRequest(request.body, actorLabel(request));
    if (res.statusCode === 204 || res.body === undefined) {
      return reply.code(204).send();
    }
    return reply.code(res.statusCode).send(res.body);
  });

  app.get("/api/v1/ai/approvals", { preHandler: requireStaff }, async (request) => {
    const query = (request.query ?? {}) as Record<string, unknown>;
    const statusRaw = typeof query.status === "string" ? query.status : undefined;
    const status: ApprovalStatus | undefined =
      statusRaw === "pending" ||
      statusRaw === "approved" ||
      statusRaw === "rejected" ||
      statusRaw === "executed" ||
      statusRaw === "expired"
        ? statusRaw
        : undefined;
    return {
      approvals: repos.audit.listApprovals(status).map(toSafeApprovalResponse),
    };
  });

  app.post(
    "/api/v1/ai/approvals/:id/approve",
    { preHandler: requireStaff },
    async (request) => {
      const { id } = request.params as { id: string };
      return mcp.approveAction(id, actorLabel(request));
    },
  );

  app.post(
    "/api/v1/ai/approvals/:id/reject",
    { preHandler: requireStaff },
    async (request) => {
      const { id } = request.params as { id: string };
      const body = RejectBodySchema.parse(request.body ?? {});
      return mcp.rejectAction(id, actorLabel(request), body.reason);
    },
  );

  app.get("/api/v1/ai/audit-logs", { preHandler: requireStaff }, async (request) => {
    const query = (request.query ?? {}) as Record<string, unknown>;
    const actor =
      typeof query.actor === "string" && query.actor.trim() ? query.actor.trim() : undefined;
    const toolName =
      typeof query.toolName === "string" && query.toolName.trim()
        ? query.toolName.trim()
        : undefined;
    const approvalId =
      typeof query.approvalId === "string" && query.approvalId.trim()
        ? query.approvalId.trim()
        : undefined;
    const { limit } = clampPagination(query, { limit: 100, maxLimit: 500 });

    const logs = repos.audit
      .listLogs({ actor, toolName, approvalId, limit })
      .map((log) => ({
        ...log,
        argsRedacted: redactAuditArgs(log.argsRedacted),
      }));
    return { logs };
  });
}
