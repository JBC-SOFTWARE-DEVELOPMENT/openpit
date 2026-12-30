/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { DatabaseSync } from "node:sqlite";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTransaction, type VenueRepository } from "@openpit/database";
import {
  extractApiKeyPrefix,
  generatePairingCode,
  generateToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from "../auth/crypto.js";
import {
  clearSessionCookie,
  requireAdmin,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  setSessionCookie,
} from "../auth/plugin.js";
import {
  toSafeAdminUser,
  toSafeApiKeyResponse,
  toSafePairingResponse,
} from "../dto.js";
import { AppError } from "../errors.js";

const SetupBodySchema = z.object({
  username: z.string().trim().min(2).max(64),
  password: z.string().min(8).max(256),
});

const LoginBodySchema = z.object({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(256),
});

const CreatePairingBodySchema = z.object({
  kind: z.enum(["kiosk", "tv"]),
  label: z.string().trim().min(1).max(120),
  expiresInMinutes: z.number().int().min(1).max(60).default(15),
});

const ClaimPairingBodySchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/, "Pairing code must be 6 digits"),
});

const CreateApiKeyBodySchema = z.object({
  label: z.string().trim().min(1).max(120),
  scope: z.enum(["read", "write", "mcp"]),
});

const CLAIM_WINDOW_MS = 60_000;
const CLAIM_MAX_ATTEMPTS = 10;
const LOGIN_WINDOW_MS = 60_000;
const LOGIN_MAX_ATTEMPTS = 15;

export function registerAuthRoutes(
  app: FastifyInstance,
  deps: {
    db: DatabaseSync;
    venue: VenueRepository;
    secureCookies: boolean;
    now: () => number;
  },
): void {
  const { db, venue, secureCookies, now } = deps;
  const dummyHash = hashPassword("openpit-dummy-constant-time-password");
  const claimAttempts = new Map<string, number[]>();
  const loginAttempts = new Map<string, number[]>();

  function checkSlidingRateLimit(
    buckets: Map<string, number[]>,
    ip: string,
    windowMs: number,
    maxAttempts: number,
  ): boolean {
    const currentMs = now();
    const cutoff = currentMs - windowMs;
    if (buckets.size > 128) {
      for (const [key, timestamps] of buckets) {
        const alive = timestamps.filter((ts) => ts > cutoff);
        if (alive.length === 0) {
          buckets.delete(key);
        } else {
          buckets.set(key, alive);
        }
      }
    }
    const recent = (buckets.get(ip) ?? []).filter((ts) => ts > cutoff);
    if (recent.length >= maxAttempts) {
      buckets.set(ip, recent);
      return false;
    }
    recent.push(currentMs);
    buckets.set(ip, recent);
    return true;
  }

  function checkClaimRateLimit(ip: string): boolean {
    return checkSlidingRateLimit(claimAttempts, ip, CLAIM_WINDOW_MS, CLAIM_MAX_ATTEMPTS);
  }

  function checkLoginRateLimit(ip: string): boolean {
    return checkSlidingRateLimit(loginAttempts, ip, LOGIN_WINDOW_MS, LOGIN_MAX_ATTEMPTS);
  }

  function createSessionForUser(userId: string): string {
    const rawToken = generateToken(32);
    const nowMs = now();
    venue.createAdminSession({
      tokenHash: hashToken(rawToken),
      adminUserId: userId,
      createdAt: new Date(nowMs).toISOString(),
      expiresAt: new Date(nowMs + SESSION_TTL_SECONDS * 1000).toISOString(),
    });
    return rawToken;
  }

  app.get("/api/v1/auth/status", async (request) => {
    const needsSetup = venue.listAdminUsers().length === 0;
    const user =
      request.auth.kind === "admin" && request.auth.id
        ? venue.getAdminUserById(request.auth.id)
        : null;
    return {
      needsSetup,
      authenticated: request.auth.kind !== "anonymous",
      authKind: request.auth.kind,
      user: user ? toSafeAdminUser(user) : null,
    };
  });

  app.post("/api/v1/auth/setup", async (request, reply) => {
    const body = SetupBodySchema.parse(request.body);
    // Reject early before expensive scrypt hashing if setup is already complete.
    if (venue.listAdminUsers().length > 0) {
      throw new AppError("ALREADY_CONFIGURED", "Admin account already exists", 409);
    }
    const passwordHash = hashPassword(body.password);

    const user = withTransaction(db, () => {
      if (venue.listAdminUsers().length > 0) {
        throw new AppError("ALREADY_CONFIGURED", "Admin account already exists", 409);
      }
      return venue.createAdminUser({
        username: body.username,
        passwordHash,
        role: "admin",
        createdAt: new Date(now()).toISOString(),
      });
    });

    const rawToken = createSessionForUser(user.id);
    setSessionCookie(reply, rawToken, request, secureCookies);

    return reply.code(201).send({ user: toSafeAdminUser(user) });
  });

  app.post("/api/v1/auth/login", async (request, reply) => {
    if (!checkLoginRateLimit(request.ip)) {
      return reply.code(429).send({
        error: "Too many login attempts, please wait a minute",
        code: "RATE_LIMITED",
      });
    }
    const body = LoginBodySchema.parse(request.body);
    const user = venue.getAdminUserByUsername(body.username);
    const passwordOk = verifyPassword(body.password, user ? user.passwordHash : dummyHash);
    if (!user || !passwordOk) {
      return reply.code(401).send({ error: "Invalid credentials" });
    }

    const rawToken = createSessionForUser(user.id);
    setSessionCookie(reply, rawToken, request, secureCookies);
    return reply.send({ user: toSafeAdminUser(user) });
  });

  app.post("/api/v1/auth/logout", async (request, reply) => {
    const cookieToken = request.cookies[SESSION_COOKIE_NAME];
    if (cookieToken) {
      venue.deleteAdminSession(hashToken(cookieToken));
    }
    clearSessionCookie(reply, request, secureCookies);
    return reply.send({ ok: true });
  });

  app.post(
    "/api/v1/pairings",
    { preHandler: requireAdmin },
    async (request, reply) => {
      const body = CreatePairingBodySchema.parse(request.body);
      const nowMs = now();
      const expiresAt = new Date(nowMs + body.expiresInMinutes * 60_000).toISOString();

      let pairingCode = generatePairingCode();
      for (let attempt = 0; attempt < 10; attempt++) {
        if (!venue.getDevicePairingByCode(pairingCode)) break;
        pairingCode = generatePairingCode();
      }
      if (venue.getDevicePairingByCode(pairingCode)) {
        throw new AppError("CODE_GENERATION_FAILED", "Could not allocate pairing code", 500);
      }

      const record = venue.createDevicePairing({
        kind: body.kind,
        label: body.label,
        pairingCode,
        pairingExpiresAt: expiresAt,
        createdAt: new Date(nowMs).toISOString(),
      });

      return reply.code(201).send({
        pairing: toSafePairingResponse(record),
        pairingCode,
      });
    },
  );

  app.post("/api/v1/pairings/claim", async (request, reply) => {
    const ip = request.ip ?? request.socket?.remoteAddress ?? "unknown";
    if (!checkClaimRateLimit(ip)) {
      return reply.code(429).send({ error: "Too many pairing attempts; try again later" });
    }

    const body = ClaimPairingBodySchema.parse(request.body);
    const existing = venue.getDevicePairingByCode(body.code);
    if (!existing) {
      return reply.code(404).send({ error: "Invalid pairing code" });
    }
    if (existing.revokedAt) {
      return reply.code(409).send({ error: "Pairing has been revoked" });
    }
    if (existing.pairedAt) {
      return reply.code(409).send({ error: "Pairing code already claimed" });
    }
    if (existing.pairingExpiresAt && Date.parse(existing.pairingExpiresAt) <= now()) {
      return reply.code(410).send({ error: "Pairing code expired" });
    }

    const rawToken = `op_${existing.kind}_${generateToken(24)}`;
    const updated = venue.completeDevicePairing(
      existing.id,
      hashToken(rawToken),
      new Date(now()).toISOString(),
    );
    if (!updated) {
      return reply.code(409).send({ error: "Pairing code already claimed or revoked" });
    }

    return reply.send({
      pairing: toSafePairingResponse(updated),
      token: rawToken,
    });
  });

  app.get(
    "/api/v1/pairings",
    { preHandler: requireAdmin },
    async (request) => {
      const query = request.query as Record<string, unknown> | undefined;
      const kind =
        query?.kind === "kiosk" || query?.kind === "tv" ? query.kind : undefined;
      return {
        pairings: venue.listDevicePairings(kind).map(toSafePairingResponse),
      };
    },
  );

  app.delete(
    "/api/v1/pairings/:id",
    { preHandler: requireAdmin },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const revoked = venue.revokeDevicePairing(id, new Date(now()).toISOString());
      if (!revoked) {
        return reply.code(404).send({ error: "Pairing not found" });
      }
      return reply.send({ pairing: toSafePairingResponse(revoked) });
    },
  );

  app.post(
    "/api/v1/api-keys",
    { preHandler: requireAdmin },
    async (request, reply) => {
      const body = CreateApiKeyBodySchema.parse(request.body);
      const rawKey = `op_${body.scope}_${generateToken(24)}`;
      const record = venue.createApiKey({
        label: body.label,
        scope: body.scope,
        keyPrefix: extractApiKeyPrefix(rawKey),
        keyHash: hashToken(rawKey),
        createdAt: new Date(now()).toISOString(),
      });

      return reply.code(201).send({
        apiKey: toSafeApiKeyResponse(record),
        key: rawKey,
      });
    },
  );

  app.get(
    "/api/v1/api-keys",
    { preHandler: requireAdmin },
    async () => {
      return {
        apiKeys: venue.listApiKeys().map(toSafeApiKeyResponse),
      };
    },
  );

  app.delete(
    "/api/v1/api-keys/:id",
    { preHandler: requireAdmin },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const revoked = venue.revokeApiKey(id, new Date(now()).toISOString());
      if (!revoked) {
        return reply.code(404).send({ error: "API key not found" });
      }
      return reply.send({ apiKey: toSafeApiKeyResponse(revoked) });
    },
  );
}
