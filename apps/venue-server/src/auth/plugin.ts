/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { ApiKeyScope, DeviceKind } from "@openpit/database";
import type { VenueServerRepos } from "../types.js";
import { hashToken } from "./crypto.js";

export const SESSION_COOKIE_NAME = "openpit_session";
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

export type AuthKind = "anonymous" | "admin" | "kiosk" | "api_key" | "rig";

export interface AuthContext {
  kind: AuthKind;
  id?: string;
  username?: string;
  scope?: ApiKeyScope;
  rigId?: string;
  deviceKind?: DeviceKind;
}

declare module "fastify" {
  interface FastifyRequest {
    auth: AuthContext;
  }
}

export function isStaffAuth(auth: AuthContext): boolean {
  return auth.kind === "admin" || auth.kind === "kiosk";
}

function getHeaderString(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string | undefined {
  const value = headers[name.toLowerCase()];
  if (typeof value === "string" && value.trim().length > 0) return value.trim();
  if (Array.isArray(value) && value[0] && value[0].trim().length > 0) return value[0].trim();
  return undefined;
}

export function extractBearerToken(
  headers: Record<string, string | string[] | undefined>,
): string | undefined {
  const authHeader = getHeaderString(headers, "authorization");
  if (!authHeader) return undefined;
  const match = /^Bearer\s+(.+)$/i.exec(authHeader);
  const token = match?.[1]?.trim();
  return token && token.length > 0 ? token : undefined;
}

export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

export function resolveAuthFromRequest(
  repos: Pick<VenueServerRepos, "venue" | "rigs">,
  params: {
    headers: Record<string, string | string[] | undefined>;
    cookies?: Record<string, string | undefined>;
    queryToken?: string;
    nowMs?: number;
  },
): AuthContext {
  const nowMs = params.nowMs ?? Date.now();
  const cookies = params.cookies ?? parseCookieHeader(getHeaderString(params.headers, "cookie"));

  // 1. Admin session cookie
  const sessionCookie = cookies[SESSION_COOKIE_NAME];
  if (sessionCookie) {
    const tokenHash = hashToken(sessionCookie);
    const session = repos.venue.getAdminSession(tokenHash);
    if (session) {
      if (Date.parse(session.expiresAt) > nowMs) {
        const user = repos.venue.getAdminUserById(session.adminUserId);
        if (user) {
          return {
            kind: "admin",
            id: user.id,
            username: user.username,
            scope: "write",
          };
        }
      } else {
        repos.venue.deleteAdminSession(tokenHash);
      }
    }
  }

  // 2. Rig header token
  const rigHeaderToken = getHeaderString(params.headers, "x-rig-token");
  if (rigHeaderToken) {
    const rig = repos.rigs.getRigByTokenHash(hashToken(rigHeaderToken));
    if (rig) {
      return {
        kind: "rig",
        id: rig.id,
        rigId: rig.id,
      };
    }
  }

  // 3. Kiosk / TV / API Key (via X-API-Key, Authorization: Bearer, or optional WS query token)
  const apiKeyHeader = getHeaderString(params.headers, "x-api-key");
  const bearerToken = extractBearerToken(params.headers);
  const candidateToken = apiKeyHeader ?? bearerToken ?? params.queryToken?.trim();

  if (candidateToken) {
    const tokenHash = hashToken(candidateToken);

    const apiKey = repos.venue.getApiKeyByHash(tokenHash);
    if (apiKey && !apiKey.revokedAt) {
      repos.venue.touchApiKeyLastUsed(apiKey.id, new Date(nowMs).toISOString());
      return {
        kind: "api_key",
        id: apiKey.id,
        scope: apiKey.scope,
      };
    }

    const pairing = repos.venue.getDevicePairingByTokenHash(tokenHash);
    if (pairing && !pairing.revokedAt && pairing.pairedAt) {
      if (pairing.kind === "kiosk") {
        return {
          kind: "kiosk",
          id: pairing.id,
          scope: "write",
          deviceKind: "kiosk",
        };
      }
      // Paired TV displays get read-only non-staff access.
      return {
        kind: "api_key",
        id: pairing.id,
        scope: "read",
        deviceKind: "tv",
      };
    }

    // Allow rig agents and rig cockpit WebSockets to authenticate via Authorization: Bearer or WS queryToken (not X-API-Key).
    if (!apiKeyHeader && (bearerToken || params.queryToken?.trim())) {
      const rig = repos.rigs.getRigByTokenHash(tokenHash);
      if (rig) {
        return {
          kind: "rig",
          id: rig.id,
          rigId: rig.id,
        };
      }
    }
  }

  return { kind: "anonymous" };
}

export function setSessionCookie(
  reply: FastifyReply,
  rawToken: string,
  request: FastifyRequest,
  secureCookies: boolean,
  maxAgeSeconds = SESSION_TTL_SECONDS,
): void {
  reply.setCookie(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: Boolean(secureCookies || request.protocol === "https"),
    maxAge: maxAgeSeconds,
  });
}

export function clearSessionCookie(
  reply: FastifyReply,
  request: FastifyRequest,
  secureCookies: boolean,
): void {
  reply.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: Boolean(secureCookies || request.protocol === "https"),
  });
}

export function registerAuthPlugin(
  app: FastifyInstance,
  repos: Pick<VenueServerRepos, "venue" | "rigs">,
  now: () => number = Date.now,
): void {
  app.decorateRequest("auth", {
    getter(): AuthContext {
      return (this as unknown as { _auth?: AuthContext })._auth ?? { kind: "anonymous" };
    },
    setter(value: AuthContext) {
      (this as unknown as { _auth: AuthContext })._auth = value;
    },
  });

  app.addHook("onRequest", async (request) => {
    request.auth = resolveAuthFromRequest(repos, {
      headers: request.headers,
      cookies: request.cookies,
      nowMs: now(),
    });
  });
}

export async function requireAdmin(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (request.auth.kind === "anonymous") {
    reply.code(401).send({ error: "Authentication required" });
    return;
  }
  if (request.auth.kind !== "admin") {
    reply.code(403).send({ error: "Admin privileges required" });
  }
}

export async function requireStaff(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (request.auth.kind === "anonymous") {
    reply.code(401).send({ error: "Authentication required" });
    return;
  }
  const ok =
    request.auth.kind === "admin" ||
    request.auth.kind === "kiosk" ||
    (request.auth.kind === "api_key" && request.auth.scope === "write");
  if (!ok) {
    reply.code(403).send({ error: "Staff privileges required" });
  }
}

export async function requireRead(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (request.auth.kind === "anonymous") {
    reply.code(401).send({ error: "Authentication required" });
    return;
  }
  const ok =
    request.auth.kind === "admin" ||
    request.auth.kind === "kiosk" ||
    (request.auth.kind === "api_key" &&
      (request.auth.scope === "read" || request.auth.scope === "write"));
  if (!ok) {
    reply.code(403).send({ error: "Read access required" });
  }
}

export async function requireReadOrRig(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  if (request.auth.kind === "anonymous") {
    reply.code(401).send({ error: "Authentication required" });
    return;
  }
  const ok =
    request.auth.kind === "rig" ||
    request.auth.kind === "admin" ||
    request.auth.kind === "kiosk" ||
    (request.auth.kind === "api_key" &&
      (request.auth.scope === "read" || request.auth.scope === "write"));
  if (!ok) {
    reply.code(403).send({ error: "Read or rig access required" });
  }
}

export async function requireRig(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (request.auth.kind === "anonymous") {
    reply.code(401).send({ error: "Rig authentication required" });
    return;
  }
  if (request.auth.kind !== "rig") {
    reply.code(403).send({ error: "Rig token required" });
  }
}

export async function requireRigOrStaff(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  if (request.auth.kind === "anonymous") {
    reply.code(401).send({ error: "Authentication required" });
    return;
  }
  const ok =
    request.auth.kind === "rig" ||
    request.auth.kind === "admin" ||
    request.auth.kind === "kiosk" ||
    (request.auth.kind === "api_key" && request.auth.scope === "write");
  if (!ok) {
    reply.code(403).send({ error: "Rig or staff privileges required" });
  }
}
