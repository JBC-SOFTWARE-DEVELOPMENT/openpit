/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { randomUUID } from "node:crypto";
import { toPublicDriver } from "@openpit/protocol";
import { signFederationPayload } from "@openpit/protocol/hmac";
import type { VenueServerRepos } from "../types.js";

export type WebhookEventType =
  | "lap.completed"
  | "lap.pb"
  | "traffic.high_score"
  | "challenge.completed"
  | "league.round_complete";

export interface DeliveryResult {
  id: string;
  url: string;
  ok: boolean;
  status: number | null;
  error?: string;
}

export interface WebhookDispatcherDeps {
  repos: Pick<VenueServerRepos, "integrations">;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  now?: () => number;
}

export interface DiscordNotifierDeps {
  repos: Pick<VenueServerRepos, "integrations">;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  now?: () => number;
}

const DEFAULT_TIMEOUT_MS = 5_000;

const FORBIDDEN_KEYS_NORMALIZED = new Set([
  "email",
  "contactemail",
  "phone",
  "waiverconsenttext",
  "waiversignedat",
  "waiverversion",
  "waivertext",
  "consenttext",
  "tags",
  "tagsjson",
  "signature",
  "signaturename",
  "answers",
  "driverid",
  "password",
  "passwordhash",
  "token",
  "tokenhash",
  "apikey",
  "keyhash",
  "secret",
  "sharedsecret",
  "confirmationtoken",
  "confirmationtokenhash",
  "authorization",
]);

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[_-]/g, "");
}

const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_PATTERN =
  /(?<![A-Za-z0-9])(?:\+?1[-.\s]?)?(?:\(\d{3}\)\s*|\d{3}[-.\s])\d{3}[-.\s]\d{4}(?![A-Za-z0-9])/g;

export function redactPiiText(value: string): string {
  return value
    .replace(EMAIL_PATTERN, "[REDACTED_EMAIL]")
    .replace(PHONE_PATTERN, "[REDACTED_PHONE]");
}

export function isForbiddenPiiOrSecretKey(key: string): boolean {
  return FORBIDDEN_KEYS_NORMALIZED.has(normalizeKey(key));
}

export function stripForbiddenPii<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripForbiddenPii(item)) as unknown as T;
  }
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (isForbiddenPiiOrSecretKey(key)) continue;
    out[key] = stripForbiddenPii(val);
  }
  return out as T;
}

export function findForbiddenPiiKey(value: unknown, path = "$"): string | null {
  if (value === null || value === undefined || typeof value !== "object") {
    return null;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const found = findForbiddenPiiKey(value[i], `${path}[${i}]`);
      if (found) return found;
    }
    return null;
  }
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (isForbiddenPiiOrSecretKey(key)) {
      return `${path}.${key}`;
    }
    const found = findForbiddenPiiKey(val, `${path}.${key}`);
    if (found) return found;
  }
  return null;
}

export function formatLapTimeMs(ms: number): string {
  const safeMs = Math.max(0, Math.round(ms));
  const minutes = Math.floor(safeMs / 60_000);
  const seconds = Math.floor((safeMs % 60_000) / 1000);
  const millis = safeMs % 1000;
  return `${minutes}:${String(seconds).padStart(2, "0")}.${String(millis).padStart(3, "0")}`;
}

export function projectSafeDriver(driver: unknown): {
  publicId: string;
  displayName: string;
  handle: string;
  passportId: string | null;
  organizationName: string | null;
} | null {
  if (!driver || typeof driver !== "object") return null;
  const d = driver as Record<string, unknown>;
  const publicId = typeof d.publicId === "string" && d.publicId.length > 0 ? d.publicId : null;
  const displayName =
    typeof d.displayName === "string" && d.displayName.length > 0 ? d.displayName : null;
  const handle = typeof d.handle === "string" && d.handle.length > 0 ? d.handle : null;
  if (!publicId || !displayName || !handle) return null;
  return {
    ...toPublicDriver({
      publicId,
      displayName,
      handle,
      passportId: typeof d.passportId === "string" ? d.passportId : null,
      organizationName: typeof d.organizationName === "string" ? d.organizationName : null,
    }),
    passportId: typeof d.passportId === "string" ? d.passportId : null,
    organizationName: typeof d.organizationName === "string" ? d.organizationName : null,
  };
}

function sanitizeEventPayload(payload: Record<string, unknown>): Record<string, unknown> {
  const cleaned = stripForbiddenPii(payload);
  if (cleaned.driver && typeof cleaned.driver === "object") {
    const safe = projectSafeDriver(cleaned.driver);
    if (safe) {
      cleaned.driver = safe;
    } else {
      delete cleaned.driver;
    }
  }
  return cleaned;
}

async function fetchWithTimeout(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchFn(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export class WebhookDispatcher {
  private readonly repos: WebhookDispatcherDeps["repos"];
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;
  private readonly now: () => number;

  constructor(deps: WebhookDispatcherDeps) {
    this.repos = deps.repos;
    this.fetchFn = deps.fetchFn ?? globalThis.fetch;
    this.timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.now = deps.now ?? Date.now;
  }

  private async deliverSingle(
    webhook: { id: string; url: string; secret: string },
    event: string,
    safePayload: Record<string, unknown>,
  ): Promise<DeliveryResult> {
    const nowMs = this.now();
    const timestampSec = Math.floor(nowMs / 1000);
    const body = JSON.stringify({
      id: `wh_${randomUUID()}`,
      event,
      timestamp: new Date(nowMs).toISOString(),
      data: safePayload,
    });
    const signature = signFederationPayload(webhook.secret, timestampSec, body);

    try {
      const response = await fetchWithTimeout(
        this.fetchFn,
        webhook.url,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-OpenPit-Event": event,
            "X-OpenPit-Timestamp": String(timestampSec),
            "X-OpenPit-Signature": signature,
          },
          body,
        },
        this.timeoutMs,
      );
      return {
        id: webhook.id,
        url: webhook.url,
        ok: response.ok,
        status: response.status,
        ...(response.ok ? {} : { error: `HTTP ${response.status}` }),
      };
    } catch (err) {
      return {
        id: webhook.id,
        url: webhook.url,
        ok: false,
        status: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async dispatch(
    event: WebhookEventType,
    payload: Record<string, unknown>,
    options?: { isEventGuest?: boolean },
  ): Promise<DeliveryResult[]> {
    if (options?.isEventGuest || payload.isEventGuest === true) {
      return [];
    }

    const isRecord = payload.isRecord === true;
    const subscribers = this.repos.integrations
      .listWebhooks(true)
      .filter(
        (wh) =>
          wh.events.includes(event) ||
          wh.events.includes("*") ||
          (isRecord && wh.events.includes("lap.record")),
      );
    if (subscribers.length === 0) return [];

    const safePayload = sanitizeEventPayload(payload);
    return Promise.all(subscribers.map((wh) => this.deliverSingle(wh, event, safePayload)));
  }

  async sendTest(webhookId: string): Promise<DeliveryResult | null> {
    const webhook = this.repos.integrations.getWebhookById(webhookId);
    if (!webhook) return null;
    return this.deliverSingle(webhook, "webhook.test", {
      message: "OpenPit webhook test delivery",
    });
  }
}

export interface DiscordEmbedField {
  name: string;
  value: string;
  inline?: boolean;
}

export interface DiscordWebhookPayload {
  username: string;
  embeds: Array<{
    title: string;
    description?: string;
    color: number;
    fields: DiscordEmbedField[];
    timestamp: string;
    footer: { text: string };
  }>;
}

function driverLabel(payload: Record<string, unknown>): string {
  const safe = projectSafeDriver(payload.driver);
  if (safe) return `${safe.displayName} (@${safe.handle})`;
  if (typeof payload.winnerHandle === "string" && payload.winnerHandle.length > 0) {
    return `@${payload.winnerHandle}`;
  }
  return "Guest Driver";
}

export function formatDiscordEmbed(
  event: WebhookEventType | "discord.test",
  rawPayload: Record<string, unknown>,
  timestampIso: string,
): DiscordWebhookPayload {
  const payload = sanitizeEventPayload(rawPayload);
  const fields: DiscordEmbedField[] = [];
  let title = "OpenPit Update";
  let description: string | undefined;
  let color = 0x3b82f6;

  switch (event) {
    case "lap.pb":
    case "lap.completed": {
      const isRecord = payload.isRecord === true;
      title = isRecord
        ? "New Track Record"
        : event === "lap.pb"
          ? "New Personal Best"
          : "Lap Completed";
      color = isRecord ? 0xf59e0b : 0x10b981;
      fields.push({ name: "Driver", value: driverLabel(payload), inline: true });
      if (typeof payload.lapTimeMs === "number") {
        fields.push({
          name: "Lap Time",
          value: formatLapTimeMs(payload.lapTimeMs),
          inline: true,
        });
      }
      if (typeof payload.sim === "string") {
        fields.push({ name: "Sim", value: payload.sim.toUpperCase(), inline: true });
      }
      if (typeof payload.trackSlug === "string") {
        fields.push({ name: "Track", value: payload.trackSlug, inline: true });
      }
      if (typeof payload.carSlug === "string") {
        fields.push({ name: "Car", value: payload.carSlug, inline: true });
      }
      break;
    }

    case "traffic.high_score": {
      title = "New Traffic High Score";
      color = 0xef4444;
      fields.push({ name: "Driver", value: driverLabel(payload), inline: true });
      if (typeof payload.score === "number") {
        fields.push({
          name: "Score",
          value: payload.score.toLocaleString("en-US"),
          inline: true,
        });
      }
      if (typeof payload.maxCombo === "number") {
        fields.push({ name: "Max Combo", value: `${payload.maxCombo}x`, inline: true });
      }
      if (typeof payload.trackSlug === "string") {
        fields.push({ name: "Track", value: payload.trackSlug, inline: true });
      }
      if (typeof payload.carSlug === "string") {
        fields.push({ name: "Car", value: payload.carSlug, inline: true });
      }
      break;
    }

    case "challenge.completed": {
      const challengeTitle =
        typeof payload.title === "string" && payload.title.length > 0
          ? payload.title
          : "Venue Challenge";
      title = `Challenge Completed: ${challengeTitle}`;
      color = 0x8b5cf6;
      if (typeof payload.winnerHandle === "string" || payload.driver) {
        fields.push({ name: "Winner", value: driverLabel(payload), inline: true });
      }
      if (typeof payload.sim === "string") {
        fields.push({ name: "Sim", value: payload.sim.toUpperCase(), inline: true });
      }
      if (typeof payload.trackSlug === "string") {
        fields.push({ name: "Track", value: payload.trackSlug, inline: true });
      }
      if (typeof payload.carSlug === "string") {
        fields.push({ name: "Car", value: payload.carSlug, inline: true });
      }
      break;
    }

    case "league.round_complete": {
      const leagueName =
        typeof payload.leagueName === "string" && payload.leagueName.length > 0
          ? payload.leagueName
          : "OpenPit League";
      const roundName =
        typeof payload.roundName === "string" && payload.roundName.length > 0
          ? payload.roundName
          : `Round ${String(payload.roundNumber ?? "")}`.trim();
      title = `${leagueName} — ${roundName} Complete`;
      color = 0x22c55e;
      const standings = Array.isArray(payload.standings) ? payload.standings.slice(0, 5) : [];
      if (standings.length > 0) {
        const lines = standings.map((row, idx) => {
          const r = row as Record<string, unknown>;
          const rank = typeof r.rank === "number" ? r.rank : idx + 1;
          const name =
            typeof r.displayName === "string"
              ? r.displayName
              : typeof r.handle === "string"
                ? `@${r.handle}`
                : "Driver";
          const pts = typeof r.points === "number" ? `${r.points} pts` : "";
          return `P${rank}: ${name}${pts ? ` (${pts})` : ""}`;
        });
        description = lines.join("\n");
      }
      break;
    }

    case "discord.test": {
      title = "OpenPit Discord Test";
      description = "Discord notifications are configured and active.";
      color = 0x3b82f6;
      break;
    }
  }

  return stripForbiddenPii({
    username: "OpenPit",
    embeds: [
      {
        title,
        ...(description ? { description } : {}),
        color,
        fields,
        timestamp: timestampIso,
        footer: { text: "OpenPit Venue" },
      },
    ],
  });
}

export class DiscordNotifier {
  private readonly repos: DiscordNotifierDeps["repos"];
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;
  private readonly now: () => number;

  constructor(deps: DiscordNotifierDeps) {
    this.repos = deps.repos;
    this.fetchFn = deps.fetchFn ?? globalThis.fetch;
    this.timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.now = deps.now ?? Date.now;
  }

  private async postEmbed(
    integration: { id: string; webhookUrl: string },
    body: DiscordWebhookPayload,
  ): Promise<DeliveryResult> {
    try {
      const response = await fetchWithTimeout(
        this.fetchFn,
        integration.webhookUrl,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(stripForbiddenPii(body)),
        },
        this.timeoutMs,
      );
      return {
        id: integration.id,
        url: maskDiscordWebhookUrl(integration.webhookUrl),
        ok: response.ok,
        status: response.status,
        ...(response.ok ? {} : { error: `HTTP ${response.status}` }),
      };
    } catch (err) {
      return {
        id: integration.id,
        url: maskDiscordWebhookUrl(integration.webhookUrl),
        ok: false,
        status: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async notify(
    event: WebhookEventType,
    payload: Record<string, unknown>,
    options?: { isEventGuest?: boolean },
  ): Promise<DeliveryResult[]> {
    if (options?.isEventGuest || payload.isEventGuest === true) {
      return [];
    }
    const isRecord = payload.isRecord === true;
    const subscribers = this.repos.integrations
      .listDiscordIntegrations(true)
      .filter(
        (item) =>
          item.events.includes(event) ||
          item.events.includes("*") ||
          (isRecord && item.events.includes("lap.record")),
      );
    if (subscribers.length === 0) return [];

    const timestampIso = new Date(this.now()).toISOString();
    const embedPayload = formatDiscordEmbed(event, payload, timestampIso);
    return Promise.all(subscribers.map((item) => this.postEmbed(item, embedPayload)));
  }

  async sendTest(integrationId: string): Promise<DeliveryResult | null> {
    const integration = this.repos.integrations.getDiscordIntegrationById(integrationId);
    if (!integration) return null;
    const embedPayload = formatDiscordEmbed(
      "discord.test",
      {},
      new Date(this.now()).toISOString(),
    );
    return this.postEmbed(integration, embedPayload);
  }
}

export function maskDiscordWebhookUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.username = "";
    parsed.password = "";
    parsed.search = "";
    parsed.hash = "";
    const parts = parsed.pathname.split("/").filter(Boolean);
    // Discord webhook format: /api/webhooks/{id}/{token}
    if (parts.length >= 4 && parts[parts.length - 3] === "webhooks") {
      parts[parts.length - 1] = "****";
      parsed.pathname = `/${parts.join("/")}`;
      return parsed.toString();
    }
    return `${parsed.origin}/****`;
  } catch {
    return "****";
  }
}
