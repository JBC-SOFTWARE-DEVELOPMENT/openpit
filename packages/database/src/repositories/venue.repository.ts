/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { DatabaseSync } from "node:sqlite";
import type { RigLauncherPolicy } from "@openpit/protocol";
import { asRow, asRows, newId, nowIso, type SqlRow } from "../helpers.js";

export type McpApprovalMode = "out_of_band" | "in_band";
export type DeviceKind = "kiosk" | "tv";
export type ApiKeyScope = "read" | "write" | "mcp";

export interface VenueSettingsRecord {
  id: 1;
  name: string;
  slug: string;
  logoUrl: string | null;
  primaryColor: string | null;
  accentColor: string | null;
  theme: string;
  rigLauncherPolicy: RigLauncherPolicy;
  mcpApprovalMode: McpApprovalMode;
  idleHeadline: string | null;
  idlePrompt: string | null;
  idleVideoUrl: string | null;
  timezone: string;
  updatedAt: string;
}

export interface UpdateVenueSettingsInput {
  name?: string;
  slug?: string;
  logoUrl?: string | null;
  primaryColor?: string | null;
  accentColor?: string | null;
  theme?: string;
  rigLauncherPolicy?: RigLauncherPolicy;
  mcpApprovalMode?: McpApprovalMode;
  idleHeadline?: string | null;
  idlePrompt?: string | null;
  idleVideoUrl?: string | null;
  timezone?: string;
}

export interface AdminUserRecord {
  id: string;
  username: string;
  passwordHash: string;
  role: string;
  createdAt: string;
}

export interface CreateAdminUserInput {
  id?: string;
  username: string;
  passwordHash: string;
  role?: string;
  createdAt?: string;
}

export interface AdminSessionRecord {
  tokenHash: string;
  adminUserId: string;
  expiresAt: string;
  createdAt: string;
}

export interface CreateAdminSessionInput {
  tokenHash: string;
  adminUserId: string;
  expiresAt: string;
  createdAt?: string;
}

export interface DevicePairingRecord {
  id: string;
  kind: DeviceKind;
  label: string;
  pairingCode: string | null;
  pairingExpiresAt: string | null;
  tokenHash: string | null;
  pairedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface CreateDevicePairingInput {
  id?: string;
  kind: DeviceKind;
  label: string;
  pairingCode?: string | null;
  pairingExpiresAt?: string | null;
  tokenHash?: string | null;
  pairedAt?: string | null;
  createdAt?: string;
}

export interface ApiKeyRecord {
  id: string;
  label: string;
  scope: ApiKeyScope;
  keyPrefix: string;
  keyHash: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface CreateApiKeyInput {
  id?: string;
  label: string;
  scope: ApiKeyScope;
  keyPrefix: string;
  keyHash: string;
  createdAt?: string;
}

function mapSettings(row: SqlRow): VenueSettingsRecord {
  return {
    id: 1,
    name: String(row.name),
    slug: String(row.slug),
    logoUrl: (row.logo_url as string | null) ?? null,
    primaryColor: (row.primary_color as string | null) ?? null,
    accentColor: (row.accent_color as string | null) ?? null,
    theme: String(row.theme),
    rigLauncherPolicy: row.rig_launcher_policy as RigLauncherPolicy,
    mcpApprovalMode: row.mcp_approval_mode as McpApprovalMode,
    idleHeadline: (row.idle_headline as string | null) ?? null,
    idlePrompt: (row.idle_prompt as string | null) ?? null,
    idleVideoUrl: (row.idle_video_url as string | null) ?? null,
    timezone: String(row.timezone),
    updatedAt: String(row.updated_at),
  };
}

function mapAdminUser(row: SqlRow): AdminUserRecord {
  return {
    id: String(row.id),
    username: String(row.username),
    passwordHash: String(row.password_hash),
    role: String(row.role),
    createdAt: String(row.created_at),
  };
}

function mapAdminSession(row: SqlRow): AdminSessionRecord {
  return {
    tokenHash: String(row.token_hash),
    adminUserId: String(row.admin_user_id),
    expiresAt: String(row.expires_at),
    createdAt: String(row.created_at),
  };
}

function mapDevicePairing(row: SqlRow): DevicePairingRecord {
  return {
    id: String(row.id),
    kind: row.kind as DeviceKind,
    label: String(row.label),
    pairingCode: (row.pairing_code as string | null) ?? null,
    pairingExpiresAt: (row.pairing_expires_at as string | null) ?? null,
    tokenHash: (row.token_hash as string | null) ?? null,
    pairedAt: (row.paired_at as string | null) ?? null,
    revokedAt: (row.revoked_at as string | null) ?? null,
    createdAt: String(row.created_at),
  };
}

function mapApiKey(row: SqlRow): ApiKeyRecord {
  return {
    id: String(row.id),
    label: String(row.label),
    scope: row.scope as ApiKeyScope,
    keyPrefix: String(row.key_prefix),
    keyHash: String(row.key_hash),
    createdAt: String(row.created_at),
    lastUsedAt: (row.last_used_at as string | null) ?? null,
    revokedAt: (row.revoked_at as string | null) ?? null,
  };
}

export class VenueRepository {
  constructor(private readonly db: DatabaseSync) {}

  getSettings(): VenueSettingsRecord {
    const row = asRow(this.db.prepare("SELECT * FROM venue_settings WHERE id = 1").get());
    if (!row) {
      throw new Error("venue_settings singleton row is missing");
    }
    return mapSettings(row);
  }

  updateSettings(patch: UpdateVenueSettingsInput): VenueSettingsRecord {
    const current = this.getSettings();
    const updatedAt = nowIso();
    this.db
      .prepare(
        `UPDATE venue_settings SET
          name = ?,
          slug = ?,
          logo_url = ?,
          primary_color = ?,
          accent_color = ?,
          theme = ?,
          rig_launcher_policy = ?,
          mcp_approval_mode = ?,
          idle_headline = ?,
          idle_prompt = ?,
          idle_video_url = ?,
          timezone = ?,
          updated_at = ?
        WHERE id = 1`,
      )
      .run(
        patch.name ?? current.name,
        patch.slug ?? current.slug,
        patch.logoUrl !== undefined ? patch.logoUrl : current.logoUrl,
        patch.primaryColor !== undefined ? patch.primaryColor : current.primaryColor,
        patch.accentColor !== undefined ? patch.accentColor : current.accentColor,
        patch.theme ?? current.theme,
        patch.rigLauncherPolicy ?? current.rigLauncherPolicy,
        patch.mcpApprovalMode ?? current.mcpApprovalMode,
        patch.idleHeadline !== undefined ? patch.idleHeadline : current.idleHeadline,
        patch.idlePrompt !== undefined ? patch.idlePrompt : current.idlePrompt,
        patch.idleVideoUrl !== undefined ? patch.idleVideoUrl : current.idleVideoUrl,
        patch.timezone ?? current.timezone,
        updatedAt,
      );
    return this.getSettings();
  }

  createAdminUser(input: CreateAdminUserInput): AdminUserRecord {
    const id = input.id ?? newId();
    const createdAt = input.createdAt ?? nowIso();
    this.db
      .prepare(
        `INSERT INTO admin_users (id, username, password_hash, role, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(id, input.username, input.passwordHash, input.role ?? "admin", createdAt);
    return this.getAdminUserById(id)!;
  }

  getAdminUserById(id: string): AdminUserRecord | null {
    const row = asRow(this.db.prepare("SELECT * FROM admin_users WHERE id = ?").get(id));
    return row ? mapAdminUser(row) : null;
  }

  getAdminUserByUsername(username: string): AdminUserRecord | null {
    const row = asRow(
      this.db.prepare("SELECT * FROM admin_users WHERE username = ?").get(username),
    );
    return row ? mapAdminUser(row) : null;
  }

  listAdminUsers(): AdminUserRecord[] {
    return asRows(
      this.db.prepare("SELECT * FROM admin_users ORDER BY created_at ASC").all(),
    ).map(mapAdminUser);
  }

  createAdminSession(input: CreateAdminSessionInput): AdminSessionRecord {
    const createdAt = input.createdAt ?? nowIso();
    this.db
      .prepare(
        `INSERT INTO admin_sessions (token_hash, admin_user_id, expires_at, created_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(input.tokenHash, input.adminUserId, input.expiresAt, createdAt);
    return this.getAdminSession(input.tokenHash)!;
  }

  getAdminSession(tokenHash: string): AdminSessionRecord | null {
    const row = asRow(
      this.db.prepare("SELECT * FROM admin_sessions WHERE token_hash = ?").get(tokenHash),
    );
    return row ? mapAdminSession(row) : null;
  }

  deleteAdminSession(tokenHash: string): boolean {
    const result = this.db
      .prepare("DELETE FROM admin_sessions WHERE token_hash = ?")
      .run(tokenHash);
    return result.changes > 0;
  }

  deleteExpiredAdminSessions(referenceIso = nowIso()): number {
    const result = this.db
      .prepare("DELETE FROM admin_sessions WHERE expires_at <= ?")
      .run(referenceIso);
    return Number(result.changes);
  }

  createDevicePairing(input: CreateDevicePairingInput): DevicePairingRecord {
    const id = input.id ?? newId();
    const createdAt = input.createdAt ?? nowIso();
    this.db
      .prepare(
        `INSERT INTO device_pairings (
          id, kind, label, pairing_code, pairing_expires_at, token_hash, paired_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.kind,
        input.label,
        input.pairingCode ?? null,
        input.pairingExpiresAt ?? null,
        input.tokenHash ?? null,
        input.pairedAt ?? null,
        createdAt,
      );
    return this.getDevicePairingById(id)!;
  }

  getDevicePairingById(id: string): DevicePairingRecord | null {
    const row = asRow(this.db.prepare("SELECT * FROM device_pairings WHERE id = ?").get(id));
    return row ? mapDevicePairing(row) : null;
  }

  getDevicePairingByCode(pairingCode: string): DevicePairingRecord | null {
    const row = asRow(
      this.db.prepare("SELECT * FROM device_pairings WHERE pairing_code = ?").get(pairingCode),
    );
    return row ? mapDevicePairing(row) : null;
  }

  getDevicePairingByTokenHash(tokenHash: string): DevicePairingRecord | null {
    const row = asRow(
      this.db.prepare("SELECT * FROM device_pairings WHERE token_hash = ?").get(tokenHash),
    );
    return row ? mapDevicePairing(row) : null;
  }

  listDevicePairings(kind?: DeviceKind): DevicePairingRecord[] {
    if (kind) {
      return asRows(
        this.db
          .prepare("SELECT * FROM device_pairings WHERE kind = ? ORDER BY created_at DESC")
          .all(kind),
      ).map(mapDevicePairing);
    }
    return asRows(
      this.db.prepare("SELECT * FROM device_pairings ORDER BY created_at DESC").all(),
    ).map(mapDevicePairing);
  }

  completeDevicePairing(
    id: string,
    tokenHash: string,
    pairedAt = nowIso(),
  ): DevicePairingRecord | null {
    const result = this.db
      .prepare(
        `UPDATE device_pairings
         SET token_hash = ?, paired_at = ?, pairing_code = NULL, pairing_expires_at = NULL
         WHERE id = ? AND revoked_at IS NULL AND paired_at IS NULL`,
      )
      .run(tokenHash, pairedAt, id);
    if (result.changes === 0) return null;
    return this.getDevicePairingById(id);
  }

  revokeDevicePairing(id: string, revokedAt = nowIso()): DevicePairingRecord | null {
    const result = this.db
      .prepare("UPDATE device_pairings SET revoked_at = ? WHERE id = ?")
      .run(revokedAt, id);
    if (result.changes === 0) return null;
    return this.getDevicePairingById(id);
  }

  createApiKey(input: CreateApiKeyInput): ApiKeyRecord {
    const id = input.id ?? newId();
    const createdAt = input.createdAt ?? nowIso();
    this.db
      .prepare(
        `INSERT INTO api_keys (id, label, scope, key_prefix, key_hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.label, input.scope, input.keyPrefix, input.keyHash, createdAt);
    return this.getApiKeyById(id)!;
  }

  getApiKeyById(id: string): ApiKeyRecord | null {
    const row = asRow(this.db.prepare("SELECT * FROM api_keys WHERE id = ?").get(id));
    return row ? mapApiKey(row) : null;
  }

  getApiKeyByHash(keyHash: string): ApiKeyRecord | null {
    const row = asRow(
      this.db.prepare("SELECT * FROM api_keys WHERE key_hash = ?").get(keyHash),
    );
    return row ? mapApiKey(row) : null;
  }

  listApiKeys(): ApiKeyRecord[] {
    return asRows(
      this.db.prepare("SELECT * FROM api_keys ORDER BY created_at DESC").all(),
    ).map(mapApiKey);
  }

  touchApiKeyLastUsed(id: string, lastUsedAt = nowIso()): void {
    this.db.prepare("UPDATE api_keys SET last_used_at = ? WHERE id = ?").run(lastUsedAt, id);
  }

  revokeApiKey(id: string, revokedAt = nowIso()): ApiKeyRecord | null {
    const result = this.db
      .prepare("UPDATE api_keys SET revoked_at = ? WHERE id = ?")
      .run(revokedAt, id);
    if (result.changes === 0) return null;
    return this.getApiKeyById(id);
  }
}
