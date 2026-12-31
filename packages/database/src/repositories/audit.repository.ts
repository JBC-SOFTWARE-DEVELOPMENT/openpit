/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { asRow, asRows, newId, nowIso, parseJson, withTransaction, type SqlRow } from "../helpers.js";

export type ApprovalStatus = "pending" | "approved" | "rejected" | "executed" | "expired";
export type ResolvedApprovalStatus = Exclude<ApprovalStatus, "pending">;

export interface AiActionApprovalRecord {
  id: string;
  toolName: string;
  args: Record<string, unknown>;
  impactSummary: string;
  confirmationTokenHash: string | null;
  status: ApprovalStatus;
  requestedAt: string;
  resolvedAt: string | null;
  resolvedBy: string | null;
  result: Record<string, unknown> | null;
}

export interface CreateApprovalInput {
  id?: string;
  toolName: string;
  args: Record<string, unknown>;
  impactSummary: string;
  confirmationTokenHash?: string | null;
  requestedAt?: string;
}

export interface ResolveApprovalInput {
  status: ResolvedApprovalStatus;
  resolvedBy?: string | null;
  result?: Record<string, unknown> | null;
  resolvedAt?: string;
}

export interface AiAuditLogRecord {
  id: string;
  actor: string;
  toolName: string;
  argsRedacted: Record<string, unknown>;
  outcome: string;
  approvalId: string | null;
  createdAt: string;
}

export interface AppendAuditLogInput {
  id?: string;
  actor: string;
  toolName: string;
  argsRedacted: Record<string, unknown>;
  outcome: string;
  approvalId?: string | null;
  createdAt?: string;
}

function mapApproval(row: SqlRow): AiActionApprovalRecord {
  return {
    id: String(row.id),
    toolName: String(row.tool_name),
    args: parseJson<Record<string, unknown>>(row.args_json as string | null, {}),
    impactSummary: String(row.impact_summary),
    confirmationTokenHash: (row.confirmation_token_hash as string | null) ?? null,
    status: row.status as ApprovalStatus,
    requestedAt: String(row.requested_at),
    resolvedAt: (row.resolved_at as string | null) ?? null,
    resolvedBy: (row.resolved_by as string | null) ?? null,
    result: parseJson<Record<string, unknown> | null>(row.result_json as string | null, null),
  };
}

function mapAuditLog(row: SqlRow): AiAuditLogRecord {
  return {
    id: String(row.id),
    actor: String(row.actor),
    toolName: String(row.tool_name),
    argsRedacted: parseJson<Record<string, unknown>>(row.args_redacted_json as string | null, {}),
    outcome: String(row.outcome),
    approvalId: (row.approval_id as string | null) ?? null,
    createdAt: String(row.created_at),
  };
}

export class AuditRepository {
  constructor(private readonly db: DatabaseSync) {}

  createApproval(input: CreateApprovalInput): AiActionApprovalRecord {
    const id = input.id ?? newId();
    const requestedAt = input.requestedAt ?? nowIso();
    this.db
      .prepare(
        `INSERT INTO ai_action_approvals (
          id, tool_name, args_json, impact_summary, confirmation_token_hash,
          status, requested_at
        ) VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
      )
      .run(
        id,
        input.toolName,
        JSON.stringify(input.args),
        input.impactSummary,
        input.confirmationTokenHash ?? null,
        requestedAt,
      );
    return this.getApprovalById(id)!;
  }

  getApprovalById(id: string): AiActionApprovalRecord | null {
    const row = asRow(
      this.db.prepare("SELECT * FROM ai_action_approvals WHERE id = ?").get(id),
    );
    return row ? mapApproval(row) : null;
  }

  listApprovals(status?: ApprovalStatus): AiActionApprovalRecord[] {
    if (status) {
      return asRows(
        this.db
          .prepare(
            "SELECT * FROM ai_action_approvals WHERE status = ? ORDER BY requested_at DESC",
          )
          .all(status),
      ).map(mapApproval);
    }
    return asRows(
      this.db.prepare("SELECT * FROM ai_action_approvals ORDER BY requested_at DESC").all(),
    ).map(mapApproval);
  }

  resolveApproval(
    id: string,
    input: ResolveApprovalInput,
  ): AiActionApprovalRecord | null {
    const allowedFrom: Record<ResolvedApprovalStatus, ApprovalStatus> = {
      approved: "pending",
      rejected: "pending",
      expired: "pending",
      executed: "approved",
    };
    const requiredStatus = allowedFrom[input.status];
    if (!requiredStatus) return null;

    return withTransaction(this.db, () => {
      const current = this.getApprovalById(id);
      if (!current || current.status !== requiredStatus) return null;

      const updateResult = this.db
        .prepare(
          `UPDATE ai_action_approvals SET
            status = ?,
            resolved_at = ?,
            resolved_by = ?,
            result_json = ?
          WHERE id = ? AND status = ?`,
        )
        .run(
          input.status,
          input.resolvedAt ?? nowIso(),
          input.resolvedBy !== undefined ? input.resolvedBy : current.resolvedBy,
          input.result !== undefined
            ? input.result
              ? JSON.stringify(input.result)
              : null
            : current.result
              ? JSON.stringify(current.result)
              : null,
          id,
          requiredStatus,
        );
      if (updateResult.changes === 0) return null;
      return this.getApprovalById(id);
    });
  }

  // ai_audit_logs is strictly append-only (no update or delete methods).
  appendLog(input: AppendAuditLogInput): AiAuditLogRecord {
    const id = input.id ?? newId();
    const createdAt = input.createdAt ?? nowIso();
    this.db
      .prepare(
        `INSERT INTO ai_audit_logs (
          id, actor, tool_name, args_redacted_json, outcome, approval_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.actor,
        input.toolName,
        JSON.stringify(input.argsRedacted),
        input.outcome,
        input.approvalId ?? null,
        createdAt,
      );
    const row = asRow(this.db.prepare("SELECT * FROM ai_audit_logs WHERE id = ?").get(id));
    return mapAuditLog(row!);
  }

  listLogs(filter?: {
    actor?: string;
    toolName?: string;
    approvalId?: string;
    limit?: number;
  }): AiAuditLogRecord[] {
    const clauses: string[] = [];
    const params: SQLInputValue[] = [];
    if (filter?.actor) {
      clauses.push("actor = ?");
      params.push(filter.actor);
    }
    if (filter?.toolName) {
      clauses.push("tool_name = ?");
      params.push(filter.toolName);
    }
    if (filter?.approvalId) {
      clauses.push("approval_id = ?");
      params.push(filter.approvalId);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const limitSql = filter?.limit !== undefined ? "LIMIT ?" : "";
    if (filter?.limit !== undefined) params.push(filter.limit);
    return asRows(
      this.db
        .prepare(`SELECT * FROM ai_audit_logs ${where} ORDER BY created_at DESC ${limitSql}`)
        .all(...params),
    ).map(mapAuditLog);
  }
}
