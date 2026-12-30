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

const SCRYPT_KEYLEN = 64;
const SALT_BYTES = 16;
const HEX_PATTERN = /^[0-9a-f]+$/i;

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

export function generatePairingCode(): string {
  return String(randomInt(100_000, 1_000_000));
}

export function extractApiKeyPrefix(rawKey: string): string {
  return rawKey.slice(0, 12);
}
