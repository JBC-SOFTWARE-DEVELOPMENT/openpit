/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { createHmac, timingSafeEqual } from "node:crypto";

const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/i;

/**
 * Computes the lowercase hex HMAC-SHA256 digest of `${timestampSec}.${body}`.
 */
export function signFederationPayload(
  secret: string,
  timestampSec: number,
  body: string,
): string {
  if (!secret) {
    throw new Error("Federation HMAC secret must be non-empty");
  }
  if (!Number.isInteger(timestampSec) || timestampSec < 0) {
    throw new RangeError("Federation HMAC timestampSec must be a non-negative integer");
  }
  return createHmac("sha256", secret)
    .update(`${timestampSec}.${body}`)
    .digest("hex");
}

/**
 * Verifies a federation payload HMAC-SHA256 signature and timestamp skew window
 * using constant-time byte comparison.
 */
export function verifyFederationPayload(
  secret: string,
  timestampSec: number,
  signature: string,
  body: string,
  maxSkewSec = 300,
  nowSec = Math.floor(Date.now() / 1000),
): boolean {
  if (!secret || typeof signature !== "string" || !SHA256_HEX_REGEX.test(signature)) {
    return false;
  }
  if (
    !Number.isInteger(timestampSec) ||
    timestampSec < 0 ||
    !Number.isFinite(maxSkewSec) ||
    maxSkewSec < 0 ||
    !Number.isFinite(nowSec)
  ) {
    return false;
  }
  if (Math.abs(nowSec - timestampSec) > maxSkewSec) {
    return false;
  }

  const expectedHex = signFederationPayload(secret, timestampSec, body);
  const expectedBuf = Buffer.from(expectedHex, "hex");
  const actualBuf = Buffer.from(signature, "hex");

  if (expectedBuf.length !== actualBuf.length) {
    return false;
  }

  return timingSafeEqual(expectedBuf, actualBuf);
}
