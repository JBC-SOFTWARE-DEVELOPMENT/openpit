/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { signFederationPayload, verifyFederationPayload } from "../src/hmac.js";

describe("@openpit/protocol/hmac", () => {
  const secret = "super-secret-shared-key";
  const nowSec = 1_767_000_000;
  const body = JSON.stringify({ eventId: "evt-1", lapTimeMs: 108450 });

  it("signs payloads with HMAC-SHA256 hex digest of timestamp.body", () => {
    const expected = createHmac("sha256", secret).update(`${nowSec}.${body}`).digest("hex");
    const sig = signFederationPayload(secret, nowSec, body);
    expect(sig).toBe(expected);
    expect(sig).toMatch(/^[0-9a-f]{64}$/);
  });

  it("verifies valid signatures within default 300s skew window", () => {
    const sig = signFederationPayload(secret, nowSec, body);
    expect(verifyFederationPayload(secret, nowSec, sig, body, 300, nowSec)).toBe(true);
    expect(verifyFederationPayload(secret, nowSec, sig, body, 300, nowSec + 300)).toBe(true);
    expect(verifyFederationPayload(secret, nowSec, sig, body, 300, nowSec - 300)).toBe(true);
    expect(verifyFederationPayload(secret, nowSec, sig.toUpperCase(), body, 300, nowSec)).toBe(true);
  });

  it("rejects wrong secret, tampered body, and tampered timestamp", () => {
    const sig = signFederationPayload(secret, nowSec, body);
    expect(verifyFederationPayload("wrong-secret", nowSec, sig, body, 300, nowSec)).toBe(false);
    expect(
      verifyFederationPayload(secret, nowSec, sig, `${body} `, 300, nowSec),
    ).toBe(false);
    expect(verifyFederationPayload(secret, nowSec + 1, sig, body, 300, nowSec)).toBe(false);
  });

  it("rejects expired and future timestamps beyond skew window", () => {
    const sig = signFederationPayload(secret, nowSec, body);
    expect(verifyFederationPayload(secret, nowSec, sig, body, 300, nowSec + 301)).toBe(false);
    expect(verifyFederationPayload(secret, nowSec, sig, body, 300, nowSec - 301)).toBe(false);
    expect(verifyFederationPayload(secret, nowSec, sig, body, 10, nowSec + 11)).toBe(false);
  });

  it("rejects malformed signatures, non-hex strings, wrong lengths, and empty secret", () => {
    const sig = signFederationPayload(secret, nowSec, body);
    expect(verifyFederationPayload(secret, nowSec, "", body, 300, nowSec)).toBe(false);
    expect(verifyFederationPayload(secret, nowSec, sig.slice(0, 62), body, 300, nowSec)).toBe(
      false,
    );
    expect(verifyFederationPayload(secret, nowSec, `${sig}00`, body, 300, nowSec)).toBe(false);
    expect(verifyFederationPayload(secret, nowSec, "z".repeat(64), body, 300, nowSec)).toBe(false);
    expect(verifyFederationPayload("", nowSec, sig, body, 300, nowSec)).toBe(false);
    expect(verifyFederationPayload(secret, Number.NaN, sig, body, 300, nowSec)).toBe(false);
  });

  it("rejects non-integer and negative timestamps in verify and sign helpers", () => {
    for (const badTs of [100.1, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const forgedSig = createHmac("sha256", secret).update(`${badTs}.${body}`).digest("hex");
      expect(verifyFederationPayload(secret, badTs, forgedSig, body, 300, badTs)).toBe(false);
      expect(() => signFederationPayload(secret, badTs, body)).toThrow();
    }
    expect(() => signFederationPayload("", nowSec, body)).toThrow();
  });
});
