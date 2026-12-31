/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { DatabaseSync } from "node:sqlite";
import {
  asRow,
  asRows,
  boolToInt,
  intToBool,
  newId,
  nowIso,
  parseJson,
  type SqlRow,
} from "../helpers.js";

export interface WebhookRecord {
  id: string;
  label: string;
  url: string;
  secret: string;
  events: string[];
  enabled: boolean;
  createdAt: string;
}

export interface CreateWebhookInput {
  id?: string;
  label: string;
  url: string;
  secret: string;
  events?: string[];
  enabled?: boolean;
  createdAt?: string;
}

export interface UpdateWebhookInput {
  label?: string;
  url?: string;
  secret?: string;
  events?: string[];
  enabled?: boolean;
}

export interface DiscordIntegrationRecord {
  id: string;
  label: string;
  webhookUrl: string;
  events: string[];
  enabled: boolean;
  createdAt: string;
}

export interface CreateDiscordIntegrationInput {
  id?: string;
  label: string;
  webhookUrl: string;
  events?: string[];
  enabled?: boolean;
  createdAt?: string;
}

export interface UpdateDiscordIntegrationInput {
  label?: string;
  webhookUrl?: string;
  events?: string[];
  enabled?: boolean;
}

function mapWebhook(row: SqlRow): WebhookRecord {
  return {
    id: String(row.id),
    label: String(row.label),
    url: String(row.url),
    secret: String(row.secret),
    events: parseJson<string[]>(row.events_json as string | null, []),
    enabled: intToBool(row.enabled),
    createdAt: String(row.created_at),
  };
}

function mapDiscord(row: SqlRow): DiscordIntegrationRecord {
  return {
    id: String(row.id),
    label: String(row.label),
    webhookUrl: String(row.webhook_url),
    events: parseJson<string[]>(row.events_json as string | null, []),
    enabled: intToBool(row.enabled),
    createdAt: String(row.created_at),
  };
}

export class IntegrationRepository {
  constructor(private readonly db: DatabaseSync) {}

  createWebhook(input: CreateWebhookInput): WebhookRecord {
    const id = input.id ?? newId();
    const createdAt = input.createdAt ?? nowIso();
    this.db
      .prepare(
        `INSERT INTO webhooks (id, label, url, secret, events_json, enabled, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.label,
        input.url,
        input.secret,
        JSON.stringify(input.events ?? []),
        boolToInt(input.enabled ?? true),
        createdAt,
      );
    return this.getWebhookById(id)!;
  }

  getWebhookById(id: string): WebhookRecord | null {
    const row = asRow(this.db.prepare("SELECT * FROM webhooks WHERE id = ?").get(id));
    return row ? mapWebhook(row) : null;
  }

  listWebhooks(enabledOnly = false): WebhookRecord[] {
    if (enabledOnly) {
      return asRows(
        this.db.prepare("SELECT * FROM webhooks WHERE enabled = 1 ORDER BY created_at DESC").all(),
      ).map(mapWebhook);
    }
    return asRows(
      this.db.prepare("SELECT * FROM webhooks ORDER BY created_at DESC").all(),
    ).map(mapWebhook);
  }

  updateWebhook(id: string, patch: UpdateWebhookInput): WebhookRecord | null {
    const current = this.getWebhookById(id);
    if (!current) return null;
    this.db
      .prepare(
        `UPDATE webhooks SET label = ?, url = ?, secret = ?, events_json = ?, enabled = ?
         WHERE id = ?`,
      )
      .run(
        patch.label ?? current.label,
        patch.url ?? current.url,
        patch.secret ?? current.secret,
        JSON.stringify(patch.events ?? current.events),
        boolToInt(patch.enabled ?? current.enabled),
        id,
      );
    return this.getWebhookById(id);
  }

  deleteWebhook(id: string): boolean {
    return this.db.prepare("DELETE FROM webhooks WHERE id = ?").run(id).changes > 0;
  }

  createDiscordIntegration(input: CreateDiscordIntegrationInput): DiscordIntegrationRecord {
    const id = input.id ?? newId();
    const createdAt = input.createdAt ?? nowIso();
    this.db
      .prepare(
        `INSERT INTO discord_integrations (id, label, webhook_url, events_json, enabled, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.label,
        input.webhookUrl,
        JSON.stringify(input.events ?? []),
        boolToInt(input.enabled ?? true),
        createdAt,
      );
    return this.getDiscordIntegrationById(id)!;
  }

  getDiscordIntegrationById(id: string): DiscordIntegrationRecord | null {
    const row = asRow(
      this.db.prepare("SELECT * FROM discord_integrations WHERE id = ?").get(id),
    );
    return row ? mapDiscord(row) : null;
  }

  listDiscordIntegrations(enabledOnly = false): DiscordIntegrationRecord[] {
    if (enabledOnly) {
      return asRows(
        this.db
          .prepare("SELECT * FROM discord_integrations WHERE enabled = 1 ORDER BY created_at DESC")
          .all(),
      ).map(mapDiscord);
    }
    return asRows(
      this.db.prepare("SELECT * FROM discord_integrations ORDER BY created_at DESC").all(),
    ).map(mapDiscord);
  }

  updateDiscordIntegration(
    id: string,
    patch: UpdateDiscordIntegrationInput,
  ): DiscordIntegrationRecord | null {
    const current = this.getDiscordIntegrationById(id);
    if (!current) return null;
    this.db
      .prepare(
        `UPDATE discord_integrations SET label = ?, webhook_url = ?, events_json = ?, enabled = ?
         WHERE id = ?`,
      )
      .run(
        patch.label ?? current.label,
        patch.webhookUrl ?? current.webhookUrl,
        JSON.stringify(patch.events ?? current.events),
        boolToInt(patch.enabled ?? current.enabled),
        id,
      );
    return this.getDiscordIntegrationById(id);
  }

  deleteDiscordIntegration(id: string): boolean {
    return (
      this.db.prepare("DELETE FROM discord_integrations WHERE id = ?").run(id).changes > 0
    );
  }
}
