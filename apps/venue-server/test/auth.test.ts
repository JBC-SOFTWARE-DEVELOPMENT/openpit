/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { afterEach, describe, expect, it } from "vitest";
import { createVenueServer, type VenueServerInstance } from "../src/app.js";
import { generatePairingCode, hashPassword, verifyPassword } from "../src/auth/crypto.js";

let server: VenueServerInstance | null = null;

afterEach(async () => {
  if (server) {
    await server.close();
    server = null;
  }
});

function extractSessionCookie(setCookieHeader: string | string[] | undefined): string {
  const values = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const found = values.find((v) => v.startsWith("openpit_session="));
  if (!found) {
    throw new Error(`Missing openpit_session cookie in: ${JSON.stringify(values)}`);
  }
  return found.split(";")[0]!;
}

describe("auth crypto helpers", () => {
  it("hashes and verifies passwords with per-user salt via scrypt", () => {
    const h1 = hashPassword("super-secret-password");
    const h2 = hashPassword("super-secret-password");
    expect(h1.startsWith("scrypt:")).toBe(true);
    expect(h1).not.toBe(h2);
    expect(verifyPassword("super-secret-password", h1)).toBe(true);
    expect(verifyPassword("wrong-password", h1)).toBe(false);
    expect(verifyPassword("super-secret-password", "invalid-format")).toBe(false);
    expect(verifyPassword("super-secret-password", "scrypt:bad:bad")).toBe(false);
  });

  it("generates 6-digit numeric pairing codes", () => {
    for (let i = 0; i < 20; i++) {
      const code = generatePairingCode();
      expect(code).toMatch(/^\d{6}$/);
    }
  });
});

describe("auth routes and guards", () => {
  it("supports first-run admin setup exactly once, login, logout, and cookie flags", async () => {
    server = await createVenueServer({ dbPath: ":memory:" });

    const statusBefore = await server.app.inject({
      method: "GET",
      url: "/api/v1/auth/status",
    });
    expect(statusBefore.statusCode).toBe(200);
    expect(statusBefore.json()).toMatchObject({
      needsSetup: true,
      authenticated: false,
      user: null,
    });

    // Plain HTTP LAN setup cookie must NOT have Secure flag
    const setupRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/auth/setup",
      payload: { username: "owner", password: "TrackDayPassword!1" },
    });
    expect(setupRes.statusCode).toBe(201);
    const setupBody = setupRes.body;
    expect(setupBody).not.toContain("passwordHash");
    expect(setupBody).not.toContain("tokenHash");
    expect(setupBody).not.toContain("scrypt:");

    const setCookie = String(setupRes.headers["set-cookie"]);
    expect(setCookie).toContain("openpit_session=");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).toContain("Path=/");
    expect(setCookie).not.toContain("Secure");

    const cookie = extractSessionCookie(setupRes.headers["set-cookie"]);

    // Second setup attempt must be rejected with 409
    const setupAgain = await server.app.inject({
      method: "POST",
      url: "/api/v1/auth/setup",
      payload: { username: "attacker", password: "TrackDayPassword!2" },
    });
    expect(setupAgain.statusCode).toBe(409);

    const statusAuthed = await server.app.inject({
      method: "GET",
      url: "/api/v1/auth/status",
      headers: { cookie },
    });
    expect(statusAuthed.statusCode).toBe(200);
    expect(statusAuthed.json()).toMatchObject({
      needsSetup: false,
      authenticated: true,
      user: { username: "owner" },
    });

    // Logout clears session server-side
    const logoutRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/auth/logout",
      headers: { cookie },
    });
    expect(logoutRes.statusCode).toBe(200);

    const statusAfterLogout = await server.app.inject({
      method: "GET",
      url: "/api/v1/auth/status",
      headers: { cookie },
    });
    expect(statusAfterLogout.json().authenticated).toBe(false);

    // Invalid login rejected with 401
    const badLogin = await server.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username: "owner", password: "wrong" },
    });
    expect(badLogin.statusCode).toBe(401);

    // Valid login succeeds
    const goodLogin = await server.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username: "owner", password: "TrackDayPassword!1" },
    });
    expect(goodLogin.statusCode).toBe(200);
    expect(goodLogin.body).not.toContain("passwordHash");
    expect(goodLogin.body).not.toContain("scrypt:");
  });

  it("sets Secure flag when secureCookies config indicates HTTPS", async () => {
    server = await createVenueServer({ dbPath: ":memory:", secureCookies: true });
    const setupRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/auth/setup",
      payload: { username: "owner", password: "TrackDayPassword!1" },
    });
    expect(setupRes.statusCode).toBe(201);
    const setCookie = String(setupRes.headers["set-cookie"]);
    expect(setCookie).toContain("Secure");
    expect(setCookie).toContain("HttpOnly");
  });

  it("manages 6-digit kiosk/tv pairing codes with one-time claim and enforces 401/403 guards", async () => {
    server = await createVenueServer({ dbPath: ":memory:" });

    // Anonymous access denied
    expect(
      (await server.app.inject({ method: "GET", url: "/api/v1/rigs" })).statusCode,
    ).toBe(401);
    expect(
      (await server.app.inject({ method: "GET", url: "/api/v1/pairings" })).statusCode,
    ).toBe(401);

    const setupRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/auth/setup",
      payload: { username: "admin", password: "StrongPassword123!" },
    });
    const adminCookie = extractSessionCookie(setupRes.headers["set-cookie"]);

    // Admin creates a kiosk pairing
    const createPairing = await server.app.inject({
      method: "POST",
      url: "/api/v1/pairings",
      headers: { cookie: adminCookie },
      payload: { kind: "kiosk", label: "Front Desk iPad" },
    });
    expect(createPairing.statusCode).toBe(201);
    expect(createPairing.body).not.toContain("tokenHash");
    const { pairing, pairingCode } = createPairing.json() as {
      pairing: { id: string; kind: string; label: string };
      pairingCode: string;
    };
    expect(pairingCode).toMatch(/^\d{6}$/);

    // Public claim exchanges 6-digit code for device token once
    const claimRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/pairings/claim",
      payload: { code: pairingCode },
    });
    expect(claimRes.statusCode).toBe(200);
    expect(claimRes.body).not.toContain("tokenHash");
    const { token: kioskToken } = claimRes.json() as { token: string };
    expect(typeof kioskToken).toBe("string");
    expect(kioskToken.length).toBeGreaterThan(20);

    // Re-claiming the same code must fail
    const claimAgain = await server.app.inject({
      method: "POST",
      url: "/api/v1/pairings/claim",
      payload: { code: pairingCode },
    });
    expect(claimAgain.statusCode).toBeGreaterThanOrEqual(400);

    // List pairings must never leak tokenHash or raw token
    const listPairings = await server.app.inject({
      method: "GET",
      url: "/api/v1/pairings",
      headers: { cookie: adminCookie },
    });
    expect(listPairings.statusCode).toBe(200);
    expect(listPairings.body).not.toContain("tokenHash");
    expect(listPairings.body).not.toContain(kioskToken);

    // Kiosk can access staff/read routes, but NOT admin-only routes
    const kioskRigs = await server.app.inject({
      method: "GET",
      url: "/api/v1/rigs",
      headers: { authorization: `Bearer ${kioskToken}` },
    });
    expect(kioskRigs.statusCode).toBe(200);

    const kioskCreateRig = await server.app.inject({
      method: "POST",
      url: "/api/v1/rigs",
      headers: { authorization: `Bearer ${kioskToken}` },
      payload: { name: "Rig X" },
    });
    expect(kioskCreateRig.statusCode).toBe(403);

    const kioskListKeys = await server.app.inject({
      method: "GET",
      url: "/api/v1/api-keys",
      headers: { authorization: `Bearer ${kioskToken}` },
    });
    expect(kioskListKeys.statusCode).toBe(403);

    // Revoking pairing invalidates the kiosk token
    const delPairing = await server.app.inject({
      method: "DELETE",
      url: `/api/v1/pairings/${pairing.id}`,
      headers: { cookie: adminCookie },
    });
    expect(delPairing.statusCode).toBe(200);

    const afterRevoke = await server.app.inject({
      method: "GET",
      url: "/api/v1/rigs",
      headers: { authorization: `Bearer ${kioskToken}` },
    });
    expect(afterRevoke.statusCode).toBe(401);
  });

  it("enforces API key scopes and never leaks keyHash or raw keys after creation", async () => {
    server = await createVenueServer({ dbPath: ":memory:" });
    const setupRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/auth/setup",
      payload: { username: "admin", password: "StrongPassword123!" },
    });
    const adminCookie = extractSessionCookie(setupRes.headers["set-cookie"]);

    const readKeyRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/api-keys",
      headers: { cookie: adminCookie },
      payload: { label: "TV Reader", scope: "read" },
    });
    expect(readKeyRes.statusCode).toBe(201);
    expect(readKeyRes.body).not.toContain("keyHash");
    const { apiKey: readKeyRecord, key: readKey } = readKeyRes.json() as {
      apiKey: { id: string; scope: string };
      key: string;
    };

    const writeKeyRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/api-keys",
      headers: { cookie: adminCookie },
      payload: { label: "POS Bridge", scope: "write" },
    });
    expect(writeKeyRes.statusCode).toBe(201);
    const { key: writeKey } = writeKeyRes.json() as { key: string };

    // GET /api/v1/api-keys must never leak keyHash or raw keys
    const listKeys = await server.app.inject({
      method: "GET",
      url: "/api/v1/api-keys",
      headers: { cookie: adminCookie },
    });
    expect(listKeys.statusCode).toBe(200);
    expect(listKeys.body).not.toContain("keyHash");
    expect(listKeys.body).not.toContain(readKey);
    expect(listKeys.body).not.toContain(writeKey);

    // Read key can read rigs via X-API-Key, cannot launch sessions or create rigs
    expect(
      (
        await server.app.inject({
          method: "GET",
          url: "/api/v1/rigs",
          headers: { "x-api-key": readKey },
        })
      ).statusCode,
    ).toBe(200);

    expect(
      (
        await server.app.inject({
          method: "POST",
          url: "/api/v1/rigs/demo/start",
          headers: { "x-api-key": readKey },
          payload: { rigIds: [], sim: "ac", trackSlug: "monza", carSlug: "ks_ferrari_488_gt3" },
        })
      ).statusCode,
    ).toBe(403);

    // Write key can access staff routes, not admin-only routes
    expect(
      (
        await server.app.inject({
          method: "POST",
          url: "/api/v1/rigs/demo/stop",
          headers: { "x-api-key": writeKey },
          payload: { rigIds: [] },
        })
      ).statusCode,
    ).toBe(200);

    expect(
      (
        await server.app.inject({
          method: "POST",
          url: "/api/v1/api-keys",
          headers: { "x-api-key": writeKey },
          payload: { label: "Escalated", scope: "write" },
        })
      ).statusCode,
    ).toBe(403);

    // Rig creation returns raw rigToken once, and GET /rigs never leaks tokenHash
    const rigRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/rigs",
      headers: { cookie: adminCookie },
      payload: { id: "rig-1", name: "Rig 1" },
    });
    expect(rigRes.statusCode).toBe(201);
    expect(rigRes.body).not.toContain("tokenHash");
    const { rigToken } = rigRes.json() as { rigToken: string };
    expect(rigToken.length).toBeGreaterThan(16);

    const rigsList = await server.app.inject({
      method: "GET",
      url: "/api/v1/rigs",
      headers: { cookie: adminCookie },
    });
    expect(rigsList.body).not.toContain("tokenHash");
    expect(rigsList.body).not.toContain(rigToken);

    // Revoke read key -> 401
    expect(
      (
        await server.app.inject({
          method: "DELETE",
          url: `/api/v1/api-keys/${readKeyRecord.id}`,
          headers: { cookie: adminCookie },
        })
      ).statusCode,
    ).toBe(200);

    expect(
      (
        await server.app.inject({
          method: "GET",
          url: "/api/v1/rigs",
          headers: { "x-api-key": readKey },
        })
      ).statusCode,
    ).toBe(401);
  });

  it("rate limits pairing claim attempts", async () => {
    server = await createVenueServer({ dbPath: ":memory:" });
    let lastStatus = 0;
    for (let i = 0; i < 12; i++) {
      const res = await server.app.inject({
        method: "POST",
        url: "/api/v1/pairings/claim",
        payload: { code: "000000" },
      });
      lastStatus = res.statusCode;
    }
    expect(lastStatus).toBe(429);
  });

  it("enforces tv pairing non-staff access, mcp key 403 on read/staff routes, and 410 on expired pairing codes", async () => {
    let nowMs = Date.UTC(2026, 5, 1, 12, 0, 0);
    server = await createVenueServer({ dbPath: ":memory:", now: () => nowMs });

    const setupRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/auth/setup",
      payload: { username: "admin", password: "StrongPassword123!" },
    });
    const adminCookie = extractSessionCookie(setupRes.headers["set-cookie"]);

    // Create a TV pairing that expires in 1 minute
    const tvPair = await server.app.inject({
      method: "POST",
      url: "/api/v1/pairings",
      headers: { cookie: adminCookie },
      payload: { kind: "tv", label: "Lobby TV", expiresInMinutes: 1 },
    });
    const { pairingCode: tvCode } = tvPair.json() as { pairingCode: string };

    // Create another pairing and let it expire
    const expiredPair = await server.app.inject({
      method: "POST",
      url: "/api/v1/pairings",
      headers: { cookie: adminCookie },
      payload: { kind: "tv", label: "Expired TV", expiresInMinutes: 1 },
    });
    const { pairingCode: expiredCode } = expiredPair.json() as { pairingCode: string };

    // Claim valid TV pairing
    const tvClaim = await server.app.inject({
      method: "POST",
      url: "/api/v1/pairings/claim",
      payload: { code: tvCode },
    });
    expect(tvClaim.statusCode).toBe(200);
    const { token: tvToken } = tvClaim.json() as { token: string };

    // Create rig, driver, and session with passworded joinUri
    const driver = server.repos.drivers.createDriver({
      displayName: "Private Driver",
      handle: "privd",
      email: "priv@example.com",
    });
    await server.app.inject({
      method: "POST",
      url: "/api/v1/rigs",
      headers: { cookie: adminCookie },
      payload: { id: "rig-1", name: "Rig 1" },
    });
    const launchRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/sessions/launch",
      headers: { cookie: adminCookie },
      payload: {
        mode: "hotlap",
        sim: "ac",
        trackSlug: "monza",
        carSlug: "ks_ferrari_488_gt3",
        durationMinutes: 10,
        joinUri: "acmanager://race/online/join?ip=10.0.0.5&httpPort=8081&password=secretpass",
        rigAssignments: [{ rigId: "rig-1", driverId: driver.id }],
      },
    });
    const sessionId = launchRes.json().session.id as string;

    // TV token can read rigs/sessions, but receives sanitized non-staff DTOs and redacted joinUri
    const tvRigs = await server.app.inject({
      method: "GET",
      url: "/api/v1/rigs",
      headers: { authorization: `Bearer ${tvToken}` },
    });
    expect(tvRigs.statusCode).toBe(200);
    const tvRig = tvRigs.json().rigs[0] as Record<string, unknown>;
    expect("ipAddress" in tvRig).toBe(false);
    expect("hardwareProfile" in tvRig).toBe(false);
    expect("activeDriverId" in tvRig).toBe(false);

    const tvSession = await server.app.inject({
      method: "GET",
      url: `/api/v1/sessions/${sessionId}`,
      headers: { authorization: `Bearer ${tvToken}` },
    });
    expect(tvSession.statusCode).toBe(200);
    expect(tvSession.body).not.toContain("secretpass");
    expect(tvSession.body).not.toContain(driver.id);

    // TV token cannot perform staff mutations
    expect(
      (
        await server.app.inject({
          method: "POST",
          url: "/api/v1/rigs/rig-1/pause",
          headers: { authorization: `Bearer ${tvToken}` },
          payload: {},
        })
      ).statusCode,
    ).toBe(403);

    // Write API key on rig mutation must NOT leak staff-only fields (activeDriverId/ipAddress/hardwareProfile)
    const writeKeyRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/api-keys",
      headers: { cookie: adminCookie },
      payload: { label: "Write Integration", scope: "write" },
    });
    const { key: writeKey } = writeKeyRes.json() as { key: string };
    const writeStart = await server.app.inject({
      method: "POST",
      url: "/api/v1/rigs/rig-1/start-clock",
      headers: { "x-api-key": writeKey },
    });
    expect(writeStart.statusCode).toBe(200);
    const writeRig = writeStart.json().rig as Record<string, unknown>;
    expect("activeDriverId" in writeRig).toBe(false);
    expect("ipAddress" in writeRig).toBe(false);
    expect("hardwareProfile" in writeRig).toBe(false);

    // MCP scope API key must get 403 on read & staff routes
    const mcpKeyRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/api-keys",
      headers: { cookie: adminCookie },
      payload: { label: "MCP Agent", scope: "mcp" },
    });
    const { key: mcpKey } = mcpKeyRes.json() as { key: string };
    expect(
      (
        await server.app.inject({
          method: "GET",
          url: "/api/v1/rigs",
          headers: { "x-api-key": mcpKey },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await server.app.inject({
          method: "POST",
          url: "/api/v1/rigs/demo/stop",
          headers: { "x-api-key": mcpKey },
          payload: { rigIds: [] },
        })
      ).statusCode,
    ).toBe(403);

    // Advance past expiry -> claim returns 410
    nowMs += 61_000;
    const expiredClaim = await server.app.inject({
      method: "POST",
      url: "/api/v1/pairings/claim",
      payload: { code: expiredCode },
    });
    expect(expiredClaim.statusCode).toBe(410);
  });

  it("allows rig tokens to bootstrap their own rig, policy, and presets while blocking cross-rig reads", async () => {
    server = await createVenueServer({ dbPath: ":memory:" });
    const setupRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/auth/setup",
      payload: { username: "admin", password: "StrongPassword123!" },
    });
    const adminCookie = extractSessionCookie(setupRes.headers["set-cookie"]);

    const rig1Res = await server.app.inject({
      method: "POST",
      url: "/api/v1/rigs",
      headers: { cookie: adminCookie },
      payload: { id: "rig-1", name: "Rig 1", launcherPolicyOverride: "walkup_presets" },
    });
    expect(rig1Res.statusCode).toBe(201);
    const rig1Token = (rig1Res.json() as { rigToken: string }).rigToken;

    const rig2Res = await server.app.inject({
      method: "POST",
      url: "/api/v1/rigs",
      headers: { cookie: adminCookie },
      payload: { id: "rig-2", name: "Rig 2" },
    });
    expect(rig2Res.statusCode).toBe(201);

    const presetRes = await server.app.inject({
      method: "POST",
      url: "/api/v1/presets",
      headers: { cookie: adminCookie },
      payload: {
        name: "Monza GT3",
        sim: "ac",
        mode: "hotlap",
        trackSlug: "monza",
        carSlug: "ks_ferrari_488_gt3",
        durationMinutes: 15,
      },
    });
    expect(presetRes.statusCode).toBe(201);
    const presetId = (presetRes.json() as { preset: { id: string } }).preset.id;

    // Rig 1 token can read its own rig, policy, and presets
    const ownRig = await server.app.inject({
      method: "GET",
      url: "/api/v1/rigs/rig-1",
      headers: { authorization: `Bearer ${rig1Token}` },
    });
    expect(ownRig.statusCode).toBe(200);
    expect(ownRig.json().rig.id).toBe("rig-1");
    expect("activeDriverId" in (ownRig.json().rig as Record<string, unknown>)).toBe(false);

    const ownPolicy = await server.app.inject({
      method: "GET",
      url: "/api/v1/rigs/rig-1/policy",
      headers: { authorization: `Bearer ${rig1Token}` },
    });
    expect(ownPolicy.statusCode).toBe(200);
    expect(ownPolicy.json().launcherPolicy).toBe("walkup_presets");

    const presetsList = await server.app.inject({
      method: "GET",
      url: "/api/v1/presets",
      headers: { authorization: `Bearer ${rig1Token}` },
    });
    expect(presetsList.statusCode).toBe(200);
    expect(presetsList.json().presets).toHaveLength(1);

    const singlePreset = await server.app.inject({
      method: "GET",
      url: `/api/v1/presets/${presetId}`,
      headers: { authorization: `Bearer ${rig1Token}` },
    });
    expect(singlePreset.statusCode).toBe(200);

    // Rig 1 token MUST get 403 on another rig's metadata, policy, or fleet list
    expect(
      (
        await server.app.inject({
          method: "GET",
          url: "/api/v1/rigs/rig-2",
          headers: { authorization: `Bearer ${rig1Token}` },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await server.app.inject({
          method: "GET",
          url: "/api/v1/rigs/rig-2/policy",
          headers: { authorization: `Bearer ${rig1Token}` },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await server.app.inject({
          method: "GET",
          url: "/api/v1/rigs",
          headers: { authorization: `Bearer ${rig1Token}` },
        })
      ).statusCode,
    ).toBe(403);
  });

  it("rate limits POST /api/v1/auth/login per IP", async () => {
    let nowMs = Date.parse("2026-12-30T14:00:00Z");
    server = await createVenueServer({ dbPath: ":memory:", now: () => nowMs });
    await server.app.inject({
      method: "POST",
      url: "/api/v1/auth/setup",
      payload: { username: "admin", password: "StrongPassword123!" },
    });

    for (let i = 0; i < 15; i += 1) {
      const res = await server.app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        payload: { username: "admin", password: "wrong-password" },
      });
      expect(res.statusCode).toBe(401);
    }

    const blocked = await server.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username: "admin", password: "StrongPassword123!" },
    });
    expect(blocked.statusCode).toBe(429);

    nowMs += 61_000;
    const recovered = await server.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username: "admin", password: "StrongPassword123!" },
    });
    expect(recovered.statusCode).toBe(200);
  });
});
