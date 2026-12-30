/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { randomUUID } from "node:crypto";
import { chmodSync, createReadStream, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { RigLauncherPolicy } from "@openpit/protocol";
import { requireAdmin, requireRead } from "../auth/plugin.js";
import type { RigCoordinator } from "../services/rig-coordinator.js";
import { SERVER_VERSION, type VenueServerRepos } from "../types.js";

const UpdateVenueSettingsBodySchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  slug: z.string().trim().min(1).max(120).optional(),
  logoUrl: z.string().nullable().optional(),
  primaryColor: z.string().nullable().optional(),
  accentColor: z.string().nullable().optional(),
  theme: z.string().min(1).max(40).optional(),
  rigLauncherPolicy: RigLauncherPolicy.optional(),
  mcpApprovalMode: z.enum(["out_of_band", "in_band"]).optional(),
  idleHeadline: z.string().nullable().optional(),
  idlePrompt: z.string().nullable().optional(),
  idleVideoUrl: z.string().nullable().optional(),
  timezone: z.string().min(1).max(64).optional(),
});

export interface RegisteredRouteMeta {
  method: string;
  url: string;
}

function toOpenApiPath(fastifyUrl: string): string {
  return fastifyUrl.replace(/:([A-Za-z0-9_]+)/g, "{$1}");
}

function inferTag(url: string): string {
  const cleaned = url.replace(/^\/api\/v1\//, "").replace(/^public\//, "");
  const first = cleaned.split("/")[0] || "venue";
  return first;
}

function extractPathParams(openApiPath: string): Array<Record<string, unknown>> {
  const params: Array<Record<string, unknown>> = [];
  const regex = /\{([A-Za-z0-9_]+)\}/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(openApiPath)) !== null) {
    params.push({
      name: match[1]!,
      in: "path",
      required: true,
      schema: { type: "string" },
    });
  }
  return params;
}

export function buildOpenApiSpec(routes: readonly RegisteredRouteMeta[]) {
  const paths: Record<string, Record<string, unknown>> = {};

  for (const route of routes) {
    if (!route.url.startsWith("/api/v1/")) continue;
    const method = route.method.toLowerCase();
    if (method === "head" || method === "options") continue;

    const openApiPath = toOpenApiPath(route.url);
    if (!paths[openApiPath]) paths[openApiPath] = {};

    const isPublic =
      route.url.startsWith("/api/v1/public/") ||
      route.url === "/api/v1/drivers/public/:id" ||
      route.url === "/api/v1/health" ||
      route.url === "/api/v1/openapi.json" ||
      route.url === "/api/v1/auth/status" ||
      route.url === "/api/v1/auth/setup" ||
      route.url === "/api/v1/auth/login" ||
      route.url === "/api/v1/auth/pair/claim";

    const parameters = extractPathParams(openApiPath);
    paths[openApiPath]![method] = {
      tags: [inferTag(route.url)],
      summary: `${route.method.toUpperCase()} ${openApiPath}`,
      ...(parameters.length > 0 ? { parameters } : {}),
      ...(isPublic
        ? { security: [] }
        : {
            security: [
              { sessionCookie: [] },
              { apiKeyHeader: [] },
              { bearerAuth: [] },
              { rigTokenHeader: [] },
            ],
          }),
      responses: {
        "200": {
          description: "Success",
          content: {
            "application/json": {
              schema: { type: "object" },
            },
          },
        },
        ...(isPublic ? {} : { "401": { description: "Authentication required" } }),
        "400": { description: "Validation error" },
      },
    };
  }

  return {
    openapi: "3.1.0",
    info: {
      title: "OpenPit Venue Server API",
      version: SERVER_VERSION,
      description:
        "LAN / offline-first sim-racing venue control plane API covering rigs, sessions, Open Track, groups, challenges, leagues, Lap Editor, leaderboards, QR waivers, branding, and SQLite backup.",
      license: {
        name: "MIT",
      },
    },
    servers: [{ url: "/" }],
    components: {
      securitySchemes: {
        sessionCookie: {
          type: "apiKey",
          in: "cookie",
          name: "openpit_session",
        },
        apiKeyHeader: {
          type: "apiKey",
          in: "header",
          name: "X-API-Key",
        },
        rigTokenHeader: {
          type: "apiKey",
          in: "header",
          name: "X-Rig-Token",
        },
        bearerAuth: {
          type: "http",
          scheme: "bearer",
        },
      },
    },
    paths,
  };
}

export function registerVenueRoutes(
  app: FastifyInstance,
  deps: {
    db: DatabaseSync;
    repos: Pick<VenueServerRepos, "venue">;
    coordinator: RigCoordinator;
    registeredRoutes: readonly RegisteredRouteMeta[];
  },
): void {
  const { db, repos, coordinator, registeredRoutes } = deps;

  app.get("/api/v1/public/venue", async () => {
    const settings = repos.venue.getSettings();
    return {
      venue: {
        name: settings.name,
        slug: settings.slug,
        logoUrl: settings.logoUrl,
        primaryColor: settings.primaryColor,
        accentColor: settings.accentColor,
        theme: settings.theme,
        idleHeadline: settings.idleHeadline,
        idlePrompt: settings.idlePrompt,
        idleVideoUrl: settings.idleVideoUrl,
        timezone: settings.timezone,
        updatedAt: settings.updatedAt,
      },
    };
  });

  app.get("/api/v1/venue/settings", { preHandler: requireRead }, async () => {
    return { settings: repos.venue.getSettings() };
  });

  app.patch("/api/v1/venue/settings", { preHandler: requireAdmin }, async (request) => {
    const body = UpdateVenueSettingsBodySchema.parse(request.body);
    const updated = repos.venue.updateSettings(body);
    if (body.rigLauncherPolicy !== undefined) {
      coordinator.setVenuePolicy(body.rigLauncherPolicy);
    }
    return { settings: updated };
  });

  app.get("/api/v1/venue/backup", { preHandler: requireAdmin }, async (_request, reply) => {
    const filename = `openpit-venue-backup-${new Date().toISOString().replace(/[:.]/g, "-")}.sqlite`;
    const backupDir = mkdtempSync(join(tmpdir(), "openpit-backup-"));
    chmodSync(backupDir, 0o700);
    const tempPath = join(backupDir, `snapshot-${randomUUID()}.sqlite`);
    const escapedPath = tempPath.replace(/'/g, "''");

    let stream: ReturnType<typeof createReadStream> | null = null;
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      if (stream && !stream.destroyed) {
        stream.destroy();
      }
      try {
        rmSync(backupDir, { recursive: true, force: true });
      } catch {
        // Ignore cleanup errors if already removed.
      }
    };

    try {
      db.exec(`VACUUM INTO '${escapedPath}'`);
      stream = createReadStream(tempPath);
    } catch (err) {
      cleanup();
      throw err;
    }

    stream.once("close", cleanup);
    stream.once("error", cleanup);
    reply.raw.once("close", () => {
      if (!reply.raw.writableEnded) {
        cleanup();
      }
    });

    return reply
      .header("Content-Type", "application/x-sqlite3")
      .header("Content-Disposition", `attachment; filename="${filename}"`)
      .send(stream);
  });

  app.get("/api/v1/openapi.json", async () => {
    return buildOpenApiSpec(registeredRoutes);
  });
}
