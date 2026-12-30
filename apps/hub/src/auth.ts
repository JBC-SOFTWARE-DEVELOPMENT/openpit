/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import {
  createHash,
  randomBytes,
  randomInt,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { verifyFederationPayload } from "@openpit/protocol/hmac";
import type { HubVenueRow } from "./db.js";
import { HubError } from "./errors.js";

const SCRYPT_KEYLEN = 64;
const SALT_BYTES = 16;
const HEX_PATTERN = /^[0-9a-f]+$/i;
const DIGITS_PATTERN = /^\d+$/;
const INVITE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export const SESSION_COOKIE_NAME = "openpit_hub_session";
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
export const HMAC_MAX_SKEW_SECONDS = 300;

export interface HubAdminContext {
  id: string;
  username: string;
}

declare module "fastify" {
  interface FastifyRequest {
    rawBody?: string;
    hubAdmin: HubAdminContext | null;
  }
}

export function hashPassword(password: string): string {
  const saltHex = randomBytes(SALT_BYTES).toString("hex");
  const hashHex = scryptSync(password, saltHex, SCRYPT_KEYLEN).toString("hex");
  return `scrypt:${saltHex}:${hashHex}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(":");
  if (parts.length !== 3) return false;
  const [scheme, saltHex, hashHex] = parts;
  if (scheme !== "scrypt" || !saltHex || !hashHex) return false;
  if (
    saltHex.length !== SALT_BYTES * 2 ||
    hashHex.length !== SCRYPT_KEYLEN * 2 ||
    !HEX_PATTERN.test(saltHex) ||
    !HEX_PATTERN.test(hashHex)
  ) {
    return false;
  }

  try {
    const expected = Buffer.from(hashHex, "hex");
    const actual = scryptSync(password, saltHex, expected.length);
    if (actual.length !== expected.length) return false;
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function generateToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function hashToken(raw: string): string {
  return createHash("sha256").update(raw, "utf8").digest("hex");
}

export function generateSharedSecret(): string {
  return `hubsec_${randomBytes(32).toString("base64url")}`;
}

export function generateClaimCode(): string {
  const parts: string[] = [];
  for (let g = 0; g < 3; g++) {
    let chunk = "";
    for (let i = 0; i < 4; i++) {
      chunk += INVITE_ALPHABET[randomInt(0, INVITE_ALPHABET.length)];
    }
    parts.push(chunk);
  }
  return `OP-${parts.join("-")}`;
}

export function generateInviteCode(length = 8): string {
  let code = "";
  for (let i = 0; i < length; i++) {
    code += INVITE_ALPHABET[randomInt(0, INVITE_ALPHABET.length)];
  }
  return code;
}

export function setAdminSessionCookie(
  reply: FastifyReply,
  rawToken: string,
  secureCookies: boolean,
): void {
  reply.setCookie(SESSION_COOKIE_NAME, rawToken, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: secureCookies,
    maxAge: SESSION_TTL_SECONDS,
  });
}

export function clearAdminSessionCookie(reply: FastifyReply, secureCookies: boolean): void {
  reply.clearCookie(SESSION_COOKIE_NAME, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: secureCookies,
  });
}

/**
 * Parses application/json as raw string first so HMAC-SHA256 verifies
 * against the exact byte sequence sent by the venue server.
 */
export function registerRawJsonParser(app: FastifyInstance): void {
  app.addContentTypeParser("application/json", { parseAs: "string" }, (request, body, done) => {
    const raw = typeof body === "string" ? body : body.toString("utf8");
    request.rawBody = raw;
    if (raw.trim() === "") {
      done(null, undefined);
      return;
    }
    try {
      done(null, JSON.parse(raw));
    } catch {
      const err = new Error("Invalid JSON body") as Error & { statusCode: number };
      err.statusCode = 400;
      done(err, undefined);
    }
  });
}

export function registerHubAuthPlugin(
  app: FastifyInstance,
  db: DatabaseSync,
  now: () => number,
): void {
  app.decorateRequest("hubAdmin", null);
  app.decorateRequest("rawBody", undefined);

  app.addHook("onRequest", async (request) => {
    request.hubAdmin = null;
    const rawToken = request.cookies?.[SESSION_COOKIE_NAME];
    if (!rawToken || typeof rawToken !== "string") return;

    const tokenHash = hashToken(rawToken);
    const nowIso = new Date(now()).toISOString();
    const row = db
      .prepare(
        `SELECT a.id, a.username, s.expires_at
         FROM hub_sessions s
         JOIN hub_admins a ON a.id = s.admin_id
         WHERE s.token_hash = ?`,
      )
      .get(tokenHash) as { id: string; username: string; expires_at: string } | undefined;

    if (!row) return;
    if (row.expires_at <= nowIso) {
      db.prepare("DELETE FROM hub_sessions WHERE token_hash = ?").run(tokenHash);
      return;
    }

    request.hubAdmin = { id: row.id, username: row.username };
  });
}

export async function requireHubAdmin(request: FastifyRequest): Promise<void> {
  if (!request.hubAdmin) {
    throw new HubError("UNAUTHORIZED", "Hub administrator authentication required", 401);
  }
}

export function readHeaderString(request: FastifyRequest, name: string): string | null {
  const val = request.headers[name.toLowerCase()];
  if (typeof val === "string") {
    const trimmed = val.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  return null;
}

export function verifyHmacRequest(
  request: FastifyRequest,
  venue: Pick<HubVenueRow, "shared_secret">,
  nowMs: number,
): boolean {
  const tsRaw = readHeaderString(request, "x-openpit-timestamp");
  const signature = readHeaderString(request, "x-openpit-signature");
  if (!tsRaw || !signature || !DIGITS_PATTERN.test(tsRaw)) {
    return false;
  }
  const timestampSec = Number.parseInt(tsRaw, 10);
  if (!Number.isSafeInteger(timestampSec) || timestampSec < 0) {
    return false;
  }
  const rawBody = request.rawBody ?? "";
  return verifyFederationPayload(
    venue.shared_secret,
    timestampSec,
    signature,
    rawBody,
    HMAC_MAX_SKEW_SECONDS,
    Math.floor(nowMs / 1000),
  );
}
