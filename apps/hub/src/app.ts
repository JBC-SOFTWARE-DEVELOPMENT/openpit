/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { DatabaseSync } from "node:sqlite";
import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import { ZodError } from "zod";
import { registerHubAuthPlugin, registerRawJsonParser } from "./auth.js";
import { openHubDatabase } from "./db.js";
import { HubError } from "./errors.js";
import { registerIngestRoutes } from "./routes/ingest.js";
import { registerInterVenueRoutes } from "./routes/inter-venue.js";
import { registerLeaderboardRoutes } from "./routes/leaderboards.js";
import { registerPassportRoutes } from "./routes/passports.js";
import { registerVenueRoutes } from "./routes/venues.js";
import { HUB_PORTAL_HTML } from "./ui/portal.js";

export interface CreateHubServerOptions {
  dbPath?: string;
  logger?: boolean;
  trustProxy?: boolean;
  secureCookies?: boolean;
  corsOrigins?: boolean | string[];
  now?: () => number;
}

export interface HubServerInstance {
  app: FastifyInstance;
  db: DatabaseSync;
  close: () => Promise<void>;
}

export async function createHubServer(
  options: CreateHubServerOptions = {},
): Promise<HubServerInstance> {
  const now = options.now ?? Date.now;
  const dbPath = options.dbPath ?? process.env.OPENPIT_HUB_DB_PATH ?? "./data/openpit-hub.sqlite";
  const secureCookies = options.secureCookies ?? false;

  const db = openHubDatabase(dbPath, new Date(now()).toISOString());
  const app = Fastify({
    logger: options.logger ?? false,
    trustProxy: options.trustProxy ?? false,
  });

  registerRawJsonParser(app);

  app.setErrorHandler((err, _request, reply) => {
    if (err instanceof HubError) {
      return reply.code(err.statusCode).send({
        error: err.message,
        code: err.code,
        ...(err.details !== undefined ? { details: err.details } : {}),
      });
    }
    if (err instanceof ZodError) {
      return reply.code(400).send({
        error: "Validation failed",
        code: "VALIDATION_ERROR",
        issues: err.issues,
      });
    }
    const statusCode =
      typeof (err as { statusCode?: unknown }).statusCode === "number"
        ? (err as { statusCode: number }).statusCode
        : 500;
    if (statusCode >= 500) {
      app.log.error(err);
      return reply.code(500).send({ error: "Internal server error" });
    }
    return reply.code(statusCode).send({
      error: err instanceof Error ? err.message : "Request error",
    });
  });

  await app.register(cookie);
  await app.register(cors, {
    origin: options.corsOrigins ?? false,
    credentials: true,
  });

  registerHubAuthPlugin(app, db, now);

  app.get("/api/v1/health", async () => ({
    ok: true,
    status: "ok",
    service: "openpit-hub",
    timestamp: new Date(now()).toISOString(),
  }));

  app.get("/", async (_request, reply) => {
    return reply
      .header("Content-Type", "text/html; charset=utf-8")
      .header("X-Content-Type-Options", "nosniff")
      .header("X-Frame-Options", "DENY")
      .send(HUB_PORTAL_HTML);
  });

  registerVenueRoutes(app, { db, secureCookies, now });
  registerIngestRoutes(app, { db, now });
  registerLeaderboardRoutes(app, { db, now });
  registerPassportRoutes(app, { db, now });
  registerInterVenueRoutes(app, { db, now });

  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    await app.close();
    db.close();
  };

  return { app, db, close };
}
