/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  clearAdminSessionCookie,
  generateSharedSecret,
  generateToken,
  hashPassword,
  hashToken,
  requireHubAdmin,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  setAdminSessionCookie,
  verifyPassword,
} from "../auth.js";
import {
  getHubSettings,
  withTransaction,
  type HubAdminRow,
  type HubVenueRow,
} from "../db.js";
import { HubError } from "../errors.js";
import { isUniqueConstraintError } from "../query.js";

const SlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(
    /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/,
    "Slug must be lowercase alphanumeric with optional hyphens",
  );

const HexColorSchema = z
  .string()
  .trim()
  .regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, "Color must be a valid hex value");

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
  }, "websiteUrl must use http or https protocol");

const RegisterVenueBodySchema = z
  .object({
    slug: SlugSchema,
    name: z.string().trim().min(1).max(120),
    city: z.string().trim().min(1).max(80).optional(),
    country: z.string().trim().min(1).max(80).optional(),
    color: HexColorSchema.optional(),
    websiteUrl: HttpUrlSchema.optional(),
  })
  .strict();

const AdminSetupBodySchema = z
  .object({
    username: z.string().trim().min(2).max(64),
    password: z.string().min(8).max(256),
  })
  .strict();

const AdminLoginBodySchema = z
  .object({
    username: z.string().trim().min(1).max(64),
    password: z.string().min(1).max(256),
  })
  .strict();

const ApproveVenueBodySchema = z
  .object({
    verifiedBadge: z.boolean().optional(),
    visible: z.boolean().optional(),
  })
  .strict();

const PatchSettingsBodySchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    registrationMode: z.enum(["approval_required", "open"]).optional(),
  })
  .strict();

function toSafeVenue(row: HubVenueRow, lapCount = 0) {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    city: row.city,
    country: row.country,
    color: row.color,
    websiteUrl: row.website_url,
    status: row.status,
    verifiedBadge: row.verified_badge === 1,
    visible: row.visible === 1,
    createdAt: row.created_at,
    approvedAt: row.approved_at,
    lapCount,
    hasSharedSecret: row.shared_secret.length > 0,
  };
}

function getVenueLapCounts(db: DatabaseSync): Map<string, number> {
  const rows = db
    .prepare(
      `SELECT venue_slug, COUNT(*) AS count
       FROM global_laps
       WHERE is_valid = 1 AND retracted = 0
       GROUP BY venue_slug`,
    )
    .all() as Array<{ venue_slug: string; count: number }>;
  const map = new Map<string, number>();
  for (const row of rows) {
    map.set(row.venue_slug, Number(row.count));
  }
  return map;
}

const HUB_LOGIN_WINDOW_MS = 60_000;
const HUB_LOGIN_MAX_ATTEMPTS = 15;

export function registerVenueRoutes(
  app: FastifyInstance,
  deps: {
    db: DatabaseSync;
    secureCookies: boolean;
    now: () => number;
  },
): void {
  const { db, secureCookies, now } = deps;
  const dummyHash = hashPassword("openpit-hub-dummy-constant-time");
  const loginAttempts = new Map<string, number[]>();

  function checkLoginRateLimit(ip: string): boolean {
    const currentMs = now();
    const cutoff = currentMs - HUB_LOGIN_WINDOW_MS;
    if (loginAttempts.size > 128) {
      for (const [key, timestamps] of loginAttempts) {
        const alive = timestamps.filter((ts) => ts > cutoff);
        if (alive.length === 0) {
          loginAttempts.delete(key);
        } else {
          loginAttempts.set(key, alive);
        }
      }
    }
    const recent = (loginAttempts.get(ip) ?? []).filter((ts) => ts > cutoff);
    if (recent.length >= HUB_LOGIN_MAX_ATTEMPTS) {
      loginAttempts.set(ip, recent);
      return false;
    }
    recent.push(currentMs);
    loginAttempts.set(ip, recent);
    return true;
  }

  function createSession(adminId: string): string {
    const rawToken = generateToken(32);
    const expiresAt = new Date(now() + SESSION_TTL_SECONDS * 1000).toISOString();
    db.prepare(
      "INSERT INTO hub_sessions (token_hash, admin_id, expires_at) VALUES (?, ?, ?)",
    ).run(hashToken(rawToken), adminId, expiresAt);
    return rawToken;
  }

  app.post("/api/v1/venues/register", async (request, reply) => {
    const body = RegisterVenueBodySchema.parse(request.body);
    const settings = getHubSettings(db);
    const nowIso = new Date(now()).toISOString();
    const status: "pending" | "approved" =
      settings.registration_mode === "open" ? "approved" : "pending";
    const approvedAt = status === "approved" ? nowIso : null;
    const id = randomUUID();
    const sharedSecret = generateSharedSecret();

    try {
      db.prepare(
        `INSERT INTO venues (
          id, slug, name, city, country, color, website_url,
          shared_secret, status, verified_badge, visible, created_at, approved_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?)`,
      ).run(
        id,
        body.slug,
        body.name,
        body.city ?? null,
        body.country ?? null,
        body.color ?? null,
        body.websiteUrl ?? null,
        sharedSecret,
        status,
        nowIso,
        approvedAt,
      );
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new HubError("VENUE_SLUG_EXISTS", `Venue slug "${body.slug}" is already registered`, 409);
      }
      throw err;
    }

    const row = db
      .prepare("SELECT * FROM venues WHERE id = ?")
      .get(id) as unknown as HubVenueRow;

    // sharedSecret is returned ONCE at registration and never exposed via GET endpoints.
    return reply.code(201).send({
      venue: toSafeVenue(row, 0),
      sharedSecret,
    });
  });

  app.get("/api/v1/venues", async () => {
    const rows = db
      .prepare(
        `SELECT * FROM venues
         WHERE status = 'approved' AND visible = 1
         ORDER BY name ASC, slug ASC`,
      )
      .all() as unknown as HubVenueRow[];
    const counts = getVenueLapCounts(db);
    return {
      venues: rows.map((row) => toSafeVenue(row, counts.get(row.slug) ?? 0)),
    };
  });

  app.get("/api/v1/admin/status", async (request) => {
    const countRow = db
      .prepare("SELECT COUNT(*) AS count FROM hub_admins")
      .get() as { count: number };
    const settings = getHubSettings(db);
    return {
      needsSetup: Number(countRow.count) === 0,
      authenticated: request.hubAdmin !== null,
      admin: request.hubAdmin,
      hub: {
        name: settings.name,
        registrationMode: settings.registration_mode,
        updatedAt: settings.updated_at,
      },
    };
  });

  app.post("/api/v1/admin/setup", async (request, reply) => {
    const body = AdminSetupBodySchema.parse(request.body);
    const nowIso = new Date(now()).toISOString();
    const adminId = randomUUID();
    const passwordHash = hashPassword(body.password);

    const sessionToken = withTransaction(db, () => {
      const countRow = db
        .prepare("SELECT COUNT(*) AS count FROM hub_admins")
        .get() as { count: number };
      if (Number(countRow.count) > 0) {
        throw new HubError("SETUP_ALREADY_COMPLETE", "Hub admin setup is already complete", 409);
      }
      db.prepare(
        "INSERT INTO hub_admins (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)",
      ).run(adminId, body.username, passwordHash, nowIso);
      return createSession(adminId);
    });

    setAdminSessionCookie(reply, sessionToken, secureCookies);
    return reply.code(201).send({
      admin: { id: adminId, username: body.username, createdAt: nowIso },
    });
  });

  app.post("/api/v1/admin/login", async (request, reply) => {
    if (!checkLoginRateLimit(request.ip)) {
      throw new HubError("RATE_LIMITED", "Too many login attempts. Please wait a minute.", 429);
    }
    const body = AdminLoginBodySchema.parse(request.body);
    const admin = db
      .prepare("SELECT * FROM hub_admins WHERE username = ?")
      .get(body.username) as unknown as HubAdminRow | undefined;

    const valid = verifyPassword(body.password, admin?.password_hash ?? dummyHash);
    if (!admin || !valid) {
      throw new HubError("INVALID_CREDENTIALS", "Invalid username or password", 401);
    }

    const rawToken = createSession(admin.id);
    setAdminSessionCookie(reply, rawToken, secureCookies);
    return {
      admin: { id: admin.id, username: admin.username, createdAt: admin.created_at },
    };
  });

  app.post("/api/v1/admin/logout", async (request, reply) => {
    const rawToken = request.cookies?.[SESSION_COOKIE_NAME];
    if (rawToken && typeof rawToken === "string") {
      db.prepare("DELETE FROM hub_sessions WHERE token_hash = ?").run(hashToken(rawToken));
    }
    clearAdminSessionCookie(reply, secureCookies);
    return { ok: true };
  });

  app.get("/api/v1/admin/venues", { preHandler: requireHubAdmin }, async () => {
    const rows = db
      .prepare("SELECT * FROM venues ORDER BY created_at DESC, slug ASC")
      .all() as unknown as HubVenueRow[];
    const counts = getVenueLapCounts(db);
    return {
      venues: rows.map((row) => toSafeVenue(row, counts.get(row.slug) ?? 0)),
    };
  });

  app.post(
    "/api/v1/admin/venues/:slug/approve",
    { preHandler: requireHubAdmin },
    async (request, reply) => {
      const { slug } = request.params as { slug: string };
      const body = ApproveVenueBodySchema.parse(request.body ?? {});
      const existing = db
        .prepare("SELECT * FROM venues WHERE slug = ?")
        .get(slug.toLowerCase()) as unknown as HubVenueRow | undefined;
      if (!existing) {
        return reply.code(404).send({ error: "Venue not found" });
      }

      const nowIso = new Date(now()).toISOString();
      const verifiedBadge =
        body.verifiedBadge !== undefined ? (body.verifiedBadge ? 1 : 0) : existing.verified_badge;
      const visible = body.visible !== undefined ? (body.visible ? 1 : 0) : existing.visible;

      db.prepare(
        `UPDATE venues
         SET status = 'approved', verified_badge = ?, visible = ?, approved_at = ?
         WHERE slug = ?`,
      ).run(verifiedBadge, visible, nowIso, existing.slug);

      const updated = db
        .prepare("SELECT * FROM venues WHERE slug = ?")
        .get(existing.slug) as unknown as HubVenueRow;
      const lapCount = getVenueLapCounts(db).get(existing.slug) ?? 0;
      return { venue: toSafeVenue(updated, lapCount) };
    },
  );

  app.post(
    "/api/v1/admin/venues/:slug/revoke",
    { preHandler: requireHubAdmin },
    async (request, reply) => {
      const { slug } = request.params as { slug: string };
      const existing = db
        .prepare("SELECT * FROM venues WHERE slug = ?")
        .get(slug.toLowerCase()) as unknown as HubVenueRow | undefined;
      if (!existing) {
        return reply.code(404).send({ error: "Venue not found" });
      }

      db.prepare("UPDATE venues SET status = 'revoked' WHERE slug = ?").run(existing.slug);
      const updated = db
        .prepare("SELECT * FROM venues WHERE slug = ?")
        .get(existing.slug) as unknown as HubVenueRow;
      const lapCount = getVenueLapCounts(db).get(existing.slug) ?? 0;
      return { venue: toSafeVenue(updated, lapCount) };
    },
  );

  app.patch("/api/v1/admin/settings", { preHandler: requireHubAdmin }, async (request) => {
    const body = PatchSettingsBodySchema.parse(request.body ?? {});
    const current = getHubSettings(db);
    const nowIso = new Date(now()).toISOString();
    const nextName = body.name ?? current.name;
    const nextMode = body.registrationMode ?? current.registration_mode;

    db.prepare(
      "UPDATE hub_settings SET name = ?, registration_mode = ?, updated_at = ? WHERE id = 1",
    ).run(nextName, nextMode, nowIso);

    return {
      hub: {
        name: nextName,
        registrationMode: nextMode,
        updatedAt: nowIso,
      },
    };
  });
}
