/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { DiscordIntegrationRecord, WebhookRecord } from "@openpit/database";
import { generateToken } from "../auth/crypto.js";
import { requireAdmin } from "../auth/plugin.js";
import {
  maskDiscordWebhookUrl,
  type DiscordNotifier,
  type WebhookDispatcher,
} from "../services/webhooks.js";
import type { VenueServerRepos } from "../types.js";

const HttpUrlSchema = z
  .string()
  .trim()
  .url()
  .refine((val) => {
    try {
      const protocol = new URL(val).protocol;
      return protocol === "http:" || protocol === "https:";
    } catch {
      return false;
    }
  }, "URL must use http or https protocol");

const WebhookEventSchema = z.enum([
  "lap.completed",
  "lap.pb",
  "lap.record",
  "traffic.high_score",
  "challenge.completed",
  "league.round_complete",
  "*",
]);

const CreateWebhookBodySchema = z.object({
  label: z.string().trim().min(1).max(120),
  url: HttpUrlSchema,
  secret: z.string().min(1).max(256).optional(),
  events: z.array(WebhookEventSchema).default(["lap.pb", "traffic.high_score", "league.round_complete"]),
  enabled: z.boolean().default(true),
});

const UpdateWebhookBodySchema = z.object({
  label: z.string().trim().min(1).max(120).optional(),
  url: HttpUrlSchema.optional(),
  secret: z.string().min(1).max(256).optional(),
  events: z.array(WebhookEventSchema).optional(),
  enabled: z.boolean().optional(),
});

const CreateDiscordBodySchema = z.object({
  label: z.string().trim().min(1).max(120),
  webhookUrl: HttpUrlSchema,
  events: z.array(WebhookEventSchema).default(["lap.pb", "traffic.high_score", "league.round_complete"]),
  enabled: z.boolean().default(true),
});

const UpdateDiscordBodySchema = z.object({
  label: z.string().trim().min(1).max(120).optional(),
  webhookUrl: HttpUrlSchema.optional(),
  events: z.array(WebhookEventSchema).optional(),
  enabled: z.boolean().optional(),
});

function toSafeWebhook(record: WebhookRecord) {
  return {
    id: record.id,
    label: record.label,
    url: record.url,
    events: record.events,
    enabled: record.enabled,
    hasSecret: record.secret.length > 0,
    createdAt: record.createdAt,
  };
}

function toSafeDiscord(record: DiscordIntegrationRecord) {
  return {
    id: record.id,
    label: record.label,
    webhookUrlMasked: maskDiscordWebhookUrl(record.webhookUrl),
    events: record.events,
    enabled: record.enabled,
    createdAt: record.createdAt,
  };
}

export function registerIntegrationRoutes(
  app: FastifyInstance,
  deps: {
    repos: Pick<VenueServerRepos, "integrations">;
    webhooks: WebhookDispatcher;
    discord: DiscordNotifier;
    now: () => number;
  },
): void {
  const { repos, webhooks, discord, now } = deps;

  // Webhooks
  app.get("/api/v1/webhooks", { preHandler: requireAdmin }, async () => {
    return { webhooks: repos.integrations.listWebhooks().map(toSafeWebhook) };
  });

  app.post("/api/v1/webhooks", { preHandler: requireAdmin }, async (request, reply) => {
    const body = CreateWebhookBodySchema.parse(request.body);
    const created = repos.integrations.createWebhook({
      label: body.label,
      url: body.url,
      secret: body.secret ?? `whsec_${generateToken(24)}`,
      events: body.events,
      enabled: body.enabled,
      createdAt: new Date(now()).toISOString(),
    });
    return reply.code(201).send({ webhook: toSafeWebhook(created) });
  });

  app.patch("/api/v1/webhooks/:id", { preHandler: requireAdmin }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = UpdateWebhookBodySchema.parse(request.body);
    const updated = repos.integrations.updateWebhook(id, body);
    if (!updated) return reply.code(404).send({ error: "Webhook not found" });
    return { webhook: toSafeWebhook(updated) };
  });

  app.delete("/api/v1/webhooks/:id", { preHandler: requireAdmin }, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!repos.integrations.deleteWebhook(id)) {
      return reply.code(404).send({ error: "Webhook not found" });
    }
    return { ok: true };
  });

  app.post("/api/v1/webhooks/:id/test", { preHandler: requireAdmin }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const delivery = await webhooks.sendTest(id);
    if (!delivery) return reply.code(404).send({ error: "Webhook not found" });
    return { delivery };
  });

  // Discord integrations
  app.get("/api/v1/discord", { preHandler: requireAdmin }, async () => {
    return { integrations: repos.integrations.listDiscordIntegrations().map(toSafeDiscord) };
  });

  app.post("/api/v1/discord", { preHandler: requireAdmin }, async (request, reply) => {
    const body = CreateDiscordBodySchema.parse(request.body);
    const created = repos.integrations.createDiscordIntegration({
      label: body.label,
      webhookUrl: body.webhookUrl,
      events: body.events,
      enabled: body.enabled,
      createdAt: new Date(now()).toISOString(),
    });
    return reply.code(201).send({ integration: toSafeDiscord(created) });
  });

  app.patch("/api/v1/discord/:id", { preHandler: requireAdmin }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = UpdateDiscordBodySchema.parse(request.body);
    const updated = repos.integrations.updateDiscordIntegration(id, body);
    if (!updated) return reply.code(404).send({ error: "Discord integration not found" });
    return { integration: toSafeDiscord(updated) };
  });

  app.delete("/api/v1/discord/:id", { preHandler: requireAdmin }, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!repos.integrations.deleteDiscordIntegration(id)) {
      return reply.code(404).send({ error: "Discord integration not found" });
    }
    return { ok: true };
  });

  app.post("/api/v1/discord/:id/test", { preHandler: requireAdmin }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const delivery = await discord.sendTest(id);
    if (!delivery) return reply.code(404).send({ error: "Discord integration not found" });
    return { delivery };
  });
}
