/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import { afterEach, describe, expect, it } from "vitest";
import { signFederationPayload } from "@openpit/protocol/hmac";
import { createHubServer, type HubServerInstance } from "../src/app.js";

let hub: HubServerInstance | null = null;

afterEach(async () => {
  if (hub) {
    await hub.close();
    hub = null;
  }
});

async function setupHubAdmin(srv: HubServerInstance): Promise<string> {
  const res = await srv.app.inject({
    method: "POST",
    url: "/api/v1/admin/setup",
    payload: { username: "hubadmin", password: "OpenLapsStrongPassword!1" },
  });
  expect(res.statusCode).toBe(201);
  const raw = Array.isArray(res.headers["set-cookie"])
    ? res.headers["set-cookie"][0]!
    : String(res.headers["set-cookie"]);
  return raw.split(";")[0]!;
}

async function registerAndApproveVenue(
  srv: HubServerInstance,
  adminCookie: string,
  venue: { slug: string; name: string; city?: string; country?: string; color?: string },
): Promise<{ slug: string; sharedSecret: string }> {
  const regRes = await srv.app.inject({
    method: "POST",
    url: "/api/v1/venues/register",
    payload: venue,
  });
  expect(regRes.statusCode).toBe(201);
  const body = regRes.json();
  expect(body.venue.status).toBe("pending");
  expect(typeof body.sharedSecret).toBe("string");
  expect(body.sharedSecret.length).toBeGreaterThan(20);

  const approveRes = await srv.app.inject({
    method: "POST",
    url: `/api/v1/admin/venues/${venue.slug}/approve`,
    headers: { cookie: adminCookie },
    payload: { verifiedBadge: true },
  });
  expect(approveRes.statusCode).toBe(200);
  expect(approveRes.json().venue.status).toBe("approved");
  return { slug: venue.slug, sharedSecret: body.sharedSecret };
}

function buildUpsertEnvelope(opts: {
  id?: string;
  eventId?: string;
  venueSlug: string;
  lapId: string;
  version?: number;
  driverPublicId?: string;
  passportId?: string | null;
  driverHandle?: string;
  sim?: "ac" | "acc" | "iracing" | "ams2" | "rf2" | "lmu" | "ac-evo";
  trackSlug?: string;
  carSlug?: string;
  carClass?: string | null;
  lapTimeMs: number;
  sectorTimesMs?: number[];
  isValid?: boolean;
  verifiedContent?: boolean;
  fixedSetup?: boolean;
  assistsUsed?: string[];
  recordedAt?: string;
}) {
  const version = opts.version ?? 1;
  const eventId = opts.eventId ?? `lap.upsert:${opts.lapId}:v${version}`;
  const nowIso = opts.recordedAt ?? "2026-12-30T12:00:00.000Z";
  return {
    id: opts.id ?? `evt-${opts.lapId}-v${version}`,
    peerId: "peer-hub-1",
    eventId,
    eventType: "lap.upsert" as const,
    payload: {
      eventId,
      version,
      venueSlug: opts.venueSlug,
      lapId: opts.lapId,
      driverPublicId: opts.driverPublicId ?? "drv_pub_1",
      passportId: opts.passportId ?? null,
      driverHandle: opts.driverHandle ?? "apex_driver",
      sim: opts.sim ?? "ac",
      trackSlug: opts.trackSlug ?? "monza",
      carSlug: opts.carSlug ?? "ks_ferrari_488_gt3",
      carClass: opts.carClass ?? "GT3",
      lapTimeMs: opts.lapTimeMs,
      sectorTimesMs: opts.sectorTimesMs ?? [34_000, 35_000, 36_000],
      isValid: opts.isValid ?? true,
      verifiedContent: opts.verifiedContent ?? true,
      fixedSetup: opts.fixedSetup ?? true,
      assistsUsed: opts.assistsUsed ?? [],
      recordedAt: nowIso,
    },
    status: "in_flight" as const,
    attempts: 0,
    nextAttemptAt: nowIso,
    lastError: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

function buildRetractEnvelope(opts: {
  venueSlug: string;
  lapId: string;
  version: number;
  reason?: string;
  retractedAt?: string;
}) {
  const eventId = `lap.retract:${opts.lapId}:v${opts.version}`;
  const ts = opts.retractedAt ?? "2026-12-30T12:05:00.000Z";
  return {
    id: `evt-retract-${opts.lapId}-v${opts.version}`,
    peerId: "peer-hub-1",
    eventId,
    eventType: "lap.retract" as const,
    payload: {
      eventId,
      version: opts.version,
      venueSlug: opts.venueSlug,
      lapId: opts.lapId,
      reason: opts.reason ?? "track_limits",
      retractedAt: ts,
    },
    status: "in_flight" as const,
    attempts: 0,
    nextAttemptAt: ts,
    lastError: null,
    createdAt: ts,
    updatedAt: ts,
  };
}

async function signedIngest(
  srv: HubServerInstance,
  venueSlug: string,
  secret: string,
  envelope: unknown,
  nowSec = Math.floor(Date.now() / 1000),
  overrideRawBody?: string,
  overrideSig?: string,
) {
  const body = overrideRawBody ?? JSON.stringify(envelope);
  const sig = overrideSig ?? signFederationPayload(secret, nowSec, JSON.stringify(envelope));
  return srv.app.inject({
    method: "POST",
    url: "/api/v1/ingest",
    headers: {
      "content-type": "application/json",
      "x-openpit-venue": venueSlug,
      "x-openpit-timestamp": String(nowSec),
      "x-openpit-signature": sig,
    },
    payload: body,
  });
}

describe("OpenLaps Hub (@openpit/hub)", () => {
  it("enforces hard zero-PII schema across every SQLite table and seeds canonical content", async () => {
    hub = await createHubServer({ dbPath: ":memory:" });

    const tables = hub.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all() as Array<{ name: string }>;
    const tableNames = tables.map((t) => t.name);
    expect(tableNames).toEqual(
      expect.arrayContaining([
        "hub_settings",
        "hub_admins",
        "hub_sessions",
        "venues",
        "canonical_content",
        "passports",
        "global_laps",
        "inter_venue_competitions",
        "inter_venue_participants",
        "inter_venue_rounds",
        "inter_venue_frozen_results",
      ]),
    );

    const forbiddenColumnPattern = /(email|phone|waiver|tags|consent|signature|address)/i;
    for (const table of tableNames) {
      const cols = hub.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
      for (const col of cols) {
        expect(col.name, `forbidden PII column ${table}.${col.name}`).not.toMatch(
          forbiddenColumnPattern,
        );
      }
    }

    const trackCount = hub.db
      .prepare("SELECT COUNT(*) AS count FROM canonical_content WHERE kind = 'track'")
      .get() as { count: number };
    const carCount = hub.db
      .prepare("SELECT COUNT(*) AS count FROM canonical_content WHERE kind = 'car'")
      .get() as { count: number };
    expect(trackCount.count).toBeGreaterThan(0);
    expect(carCount.count).toBeGreaterThan(0);
  });

  it("handles venue registration modes, admin vetting, and never leaks shared_secret on GET", async () => {
    hub = await createHubServer({ dbPath: ":memory:" });
    const statusBefore = await hub.app.inject({ method: "GET", url: "/api/v1/admin/status" });
    expect(statusBefore.statusCode).toBe(200);
    expect(statusBefore.json().needsSetup).toBe(true);
    expect(statusBefore.json().hub.registrationMode).toBe("approval_required");

    const cookie = await setupHubAdmin(hub);

    // Second setup attempt rejected
    const secondSetup = await hub.app.inject({
      method: "POST",
      url: "/api/v1/admin/setup",
      payload: { username: "other", password: "AnotherStrongPassword!1" },
    });
    expect(secondSetup.statusCode).toBe(409);

    // Approval required mode: new venue starts pending and absent from public list
    const regPending = await hub.app.inject({
      method: "POST",
      url: "/api/v1/venues/register",
      payload: {
        slug: "miami-sim-gp",
        name: "Miami Sim GP",
        city: "Miami",
        country: "US",
        color: "#ff3d2e",
        websiteUrl: "https://miamisimgp.example.com",
      },
    });
    expect(regPending.statusCode).toBe(201);
    const pendingSecret = regPending.json().sharedSecret as string;
    expect(pendingSecret).toBeTruthy();
    expect(regPending.json().venue.status).toBe("pending");

    const publicBefore = await hub.app.inject({ method: "GET", url: "/api/v1/venues" });
    expect(publicBefore.statusCode).toBe(200);
    expect(publicBefore.json().venues).toHaveLength(0);

    // Admin list shows pending venue without leaking shared_secret
    const adminVenues = await hub.app.inject({
      method: "GET",
      url: "/api/v1/admin/venues",
      headers: { cookie },
    });
    expect(adminVenues.statusCode).toBe(200);
    expect(adminVenues.body).not.toContain(pendingSecret);
    expect(adminVenues.body).not.toContain("sharedSecret");
    expect(adminVenues.body).not.toContain("shared_secret");
    expect(adminVenues.json().venues).toHaveLength(1);

    // Approve venue
    const approveRes = await hub.app.inject({
      method: "POST",
      url: "/api/v1/admin/venues/miami-sim-gp/approve",
      headers: { cookie },
      payload: { verifiedBadge: true },
    });
    expect(approveRes.statusCode).toBe(200);
    expect(approveRes.json().venue.status).toBe("approved");
    expect(approveRes.body).not.toContain(pendingSecret);

    const publicAfter = await hub.app.inject({ method: "GET", url: "/api/v1/venues" });
    expect(publicAfter.statusCode).toBe(200);
    expect(publicAfter.json().venues).toHaveLength(1);
    expect(publicAfter.body).not.toContain(pendingSecret);
    expect(publicAfter.body).not.toContain("sharedSecret");
    expect(publicAfter.body).not.toContain("shared_secret");

    // Switch to open registration mode
    const patchSettings = await hub.app.inject({
      method: "PATCH",
      url: "/api/v1/admin/settings",
      headers: { cookie },
      payload: { name: "OpenLaps Test Hub", registrationMode: "open" },
    });
    expect(patchSettings.statusCode).toBe(200);
    expect(patchSettings.json().hub.registrationMode).toBe("open");

    const regOpen = await hub.app.inject({
      method: "POST",
      url: "/api/v1/venues/register",
      payload: { slug: "austin-apex", name: "Austin Apex" },
    });
    expect(regOpen.statusCode).toBe(201);
    expect(regOpen.json().venue.status).toBe("approved");

    // Revoke venue removes it from public directory
    const revokeRes = await hub.app.inject({
      method: "POST",
      url: "/api/v1/admin/venues/austin-apex/revoke",
      headers: { cookie },
    });
    expect(revokeRes.statusCode).toBe(200);
    expect(revokeRes.json().venue.status).toBe("revoked");

    const publicAfterRevoke = await hub.app.inject({ method: "GET", url: "/api/v1/venues" });
    expect(publicAfterRevoke.json().venues.map((v: { slug: string }) => v.slug)).toEqual([
      "miami-sim-gp",
    ]);

    // Logout & verify admin route unauthorized
    await hub.app.inject({ method: "POST", url: "/api/v1/admin/logout", headers: { cookie } });
    const unauth = await hub.app.inject({ method: "GET", url: "/api/v1/admin/venues" });
    expect(unauth.statusCode).toBe(401);
  });

  it("verifies HMAC-SHA256 raw body, timestamp skew, venue approval, and rejects PII payloads with 400", async () => {
    const fixedNowMs = 1_767_200_000_000;
    const nowSec = Math.floor(fixedNowMs / 1000);
    hub = await createHubServer({ dbPath: ":memory:", now: () => fixedNowMs });
    const cookie = await setupHubAdmin(hub);

    // Pending venue rejected with 403
    const regPending = await hub.app.inject({
      method: "POST",
      url: "/api/v1/venues/register",
      payload: { slug: "pending-club", name: "Pending Club" },
    });
    const pendingSecret = regPending.json().sharedSecret as string;
    const pendingEnv = buildUpsertEnvelope({
      venueSlug: "pending-club",
      lapId: "lap-p1",
      lapTimeMs: 105_000,
    });
    const pendingIngest = await signedIngest(hub, "pending-club", pendingSecret, pendingEnv, nowSec);
    expect(pendingIngest.statusCode).toBe(403);

    // Approve venue
    const approved = await registerAndApproveVenue(hub, cookie, {
      slug: "miami-gp",
      name: "Miami GP",
    });
    const env = buildUpsertEnvelope({
      venueSlug: approved.slug,
      lapId: "lap-1",
      lapTimeMs: 105_000,
    });

    // Wrong secret -> 401
    const wrongSecret = await signedIngest(hub, approved.slug, "wrong-secret", env, nowSec);
    expect(wrongSecret.statusCode).toBe(401);

    // Tampered raw body (even whitespace difference breaks HMAC!) -> 401
    const tamperedRaw = JSON.stringify(env) + " ";
    const tampered = await signedIngest(
      hub,
      approved.slug,
      approved.sharedSecret,
      env,
      nowSec,
      tamperedRaw,
    );
    expect(tampered.statusCode).toBe(401);

    // Expired timestamp (> 300s skew) -> 401
    const expired = await signedIngest(
      hub,
      approved.slug,
      approved.sharedSecret,
      env,
      nowSec - 301,
    );
    expect(expired.statusCode).toBe(401);

    // Venue slug mismatch in payload vs header -> 403
    const forgedEnv = buildUpsertEnvelope({
      venueSlug: "other-venue",
      lapId: "lap-forged",
      lapTimeMs: 99_000,
    });
    const forged = await signedIngest(hub, approved.slug, approved.sharedSecret, forgedEnv, nowSec);
    expect(forged.statusCode).toBe(403);

    // Payload containing PII fields -> 400
    const piiEmailEnv = {
      ...env,
      payload: { ...env.payload, email: "driver@example.com" },
    };
    const piiEmailRes = await signedIngest(
      hub,
      approved.slug,
      approved.sharedSecret,
      piiEmailEnv,
      nowSec,
    );
    expect(piiEmailRes.statusCode).toBe(400);

    const piiPhoneEnv = {
      ...env,
      payload: { ...env.payload, phone: "305-555-0199" },
    };
    const piiPhoneRes = await signedIngest(
      hub,
      approved.slug,
      approved.sharedSecret,
      piiPhoneEnv,
      nowSec,
    );
    expect(piiPhoneRes.statusCode).toBe(400);

    const outerPiiEnv = {
      ...env,
      email: "outer@example.com",
    };
    const outerPiiRes = await signedIngest(
      hub,
      approved.slug,
      approved.sharedSecret,
      outerPiiEnv,
      nowSec,
    );
    expect(outerPiiRes.statusCode).toBe(400);

    // Valid signed payload -> 202
    const okRes = await signedIngest(hub, approved.slug, approved.sharedSecret, env, nowSec);
    expect(okRes.statusCode).toBe(202);
    expect(okRes.json().action).toBe("inserted");
    expect(okRes.json().verifiedContent).toBe(true);
  });

  it("handles idempotent monotonic versioning, canonical content verification, and retractions", async () => {
    const fixedNowMs = 1_767_200_000_000;
    const nowSec = Math.floor(fixedNowMs / 1000);
    hub = await createHubServer({ dbPath: ":memory:", now: () => fixedNowMs });
    const cookie = await setupHubAdmin(hub);
    const venue = await registerAndApproveVenue(hub, cookie, {
      slug: "miami-gp",
      name: "Miami GP",
    });

    // Version 2 insert with official combo
    const v2 = buildUpsertEnvelope({
      venueSlug: venue.slug,
      lapId: "lap-mono",
      version: 2,
      lapTimeMs: 108_000,
      sim: "ac",
      trackSlug: "monza",
      carSlug: "ks_ferrari_488_gt3",
      verifiedContent: true,
    });
    expect((await signedIngest(hub, venue.slug, venue.sharedSecret, v2, nowSec)).statusCode).toBe(
      202,
    );

    // Stale version 1 ignored
    const v1 = buildUpsertEnvelope({
      venueSlug: venue.slug,
      lapId: "lap-mono",
      version: 1,
      lapTimeMs: 90_000,
    });
    const staleRes = await signedIngest(hub, venue.slug, venue.sharedSecret, v1, nowSec);
    expect(staleRes.statusCode).toBe(200);
    expect(staleRes.json().action).toBe("ignored_stale");

    // Duplicate version 2 ignored
    const dupRes = await signedIngest(hub, venue.slug, venue.sharedSecret, v2, nowSec);
    expect(dupRes.statusCode).toBe(200);
    expect(dupRes.json().action).toBe("ignored_stale");

    // Modded/non-canonical track forced to verifiedContent=false even if payload claimed true
    const modded = buildUpsertEnvelope({
      venueSlug: venue.slug,
      lapId: "lap-mod",
      version: 1,
      lapTimeMs: 101_000,
      driverPublicId: "drv_mod",
      driverHandle: "mod_driver",
      sim: "ac",
      trackSlug: "custom_noncanonical_track",
      carSlug: "ks_ferrari_488_gt3",
      verifiedContent: true,
    });
    const modRes = await signedIngest(hub, venue.slug, venue.sharedSecret, modded, nowSec);
    expect(modRes.statusCode).toBe(202);
    expect(modRes.json().verifiedContent).toBe(false);

    // officialOnly=true excludes modded combo
    const officialBoard = await hub.app.inject({
      method: "GET",
      url: "/api/v1/leaderboards?sim=ac&officialOnly=true",
    });
    expect(officialBoard.json().entries).toHaveLength(1);
    expect(officialBoard.json().entries[0].lapId).toBe("lap-mono");
    expect(officialBoard.json().entries[0].lapTimeMs).toBe(108_000);

    // Newer version 3 updates lap time
    const v3 = buildUpsertEnvelope({
      venueSlug: venue.slug,
      lapId: "lap-mono",
      version: 3,
      lapTimeMs: 106_500,
      fixedSetup: false,
    });
    expect((await signedIngest(hub, venue.slug, venue.sharedSecret, v3, nowSec)).json().action).toBe(
      "updated",
    );

    const fixedOnlyBoard = await hub.app.inject({
      method: "GET",
      url: "/api/v1/leaderboards?sim=ac&trackSlug=monza&fixedSetupOnly=true",
    });
    expect(fixedOnlyBoard.json().entries).toHaveLength(0);

    const pullBoard = await hub.app.inject({
      method: "GET",
      url: "/api/v1/leaderboards/pull?sim=ac&trackSlug=monza",
    });
    expect(pullBoard.statusCode).toBe(200);
    expect(pullBoard.json().entries).toHaveLength(1);
    expect(pullBoard.json().entries[0].lapTimeMs).toBe(106_500);

    // Version 4 retraction hides lap from leaderboard
    const v4 = buildRetractEnvelope({
      venueSlug: venue.slug,
      lapId: "lap-mono",
      version: 4,
      reason: "corner_cut",
    });
    expect((await signedIngest(hub, venue.slug, venue.sharedSecret, v4, nowSec)).json().action).toBe(
      "retracted",
    );

    const afterRetract = await hub.app.inject({
      method: "GET",
      url: "/api/v1/leaderboards/pull?sim=ac&trackSlug=monza",
    });
    expect(afterRetract.json().entries).toHaveLength(0);
  });

  it("creates/claims Driver Passports and merges cross-venue rankings only when linked", async () => {
    const fixedNowMs = 1_767_200_000_000;
    const nowSec = Math.floor(fixedNowMs / 1000);
    hub = await createHubServer({ dbPath: ":memory:", now: () => fixedNowMs });
    const cookie = await setupHubAdmin(hub);

    const vMiami = await registerAndApproveVenue(hub, cookie, {
      slug: "miami-gp",
      name: "Miami GP",
      color: "#ff3d2e",
    });
    const vAustin = await registerAndApproveVenue(hub, cookie, {
      slug: "austin-sim",
      name: "Austin Sim",
      color: "#22d3ee",
    });

    // Create passport
    const createPass = await hub.app.inject({
      method: "POST",
      url: "/api/v1/passports",
      payload: {
        handle: "GlobalAce",
        displayName: "Global Ace",
        homeVenueSlug: "miami-gp",
      },
    });
    expect(createPass.statusCode).toBe(201);
    const { passport, claimCode } = createPass.json();
    expect(passport.handle).toBe("globalace");
    expect(claimCode).toBeTruthy();

    // Claim with bad code -> 401
    const badClaim = await hub.app.inject({
      method: "POST",
      url: "/api/v1/passports/claim",
      payload: { handle: "globalace", claimCode: "WRONG-CODE" },
    });
    expect(badClaim.statusCode).toBe(401);

    // Claim with valid code -> 200
    const goodClaim = await hub.app.inject({
      method: "POST",
      url: "/api/v1/passports/claim",
      payload: { handle: "GlobalAce", claimCode },
    });
    expect(goodClaim.statusCode).toBe(200);
    expect(goodClaim.json().passport.passportId).toBe(passport.passportId);

    // Linked driver posts laps at two venues on different combos -> merged into 1 ranking row
    await signedIngest(
      hub,
      vMiami.slug,
      vMiami.sharedSecret,
      buildUpsertEnvelope({
        venueSlug: vMiami.slug,
        lapId: "m-1",
        driverPublicId: "miami_drv_1",
        passportId: passport.passportId,
        driverHandle: "globalace",
        sim: "ac",
        trackSlug: "monza",
        carSlug: "ks_ferrari_488_gt3",
        lapTimeMs: 105_000,
      }),
      nowSec,
    );
    await signedIngest(
      hub,
      vAustin.slug,
      vAustin.sharedSecret,
      buildUpsertEnvelope({
        venueSlug: vAustin.slug,
        lapId: "a-1",
        driverPublicId: "austin_drv_9",
        passportId: passport.passportId,
        driverHandle: "globalace",
        sim: "ac",
        trackSlug: "spa",
        carSlug: "ks_ferrari_488_gt3",
        lapTimeMs: 136_000,
      }),
      nowSec,
    );

    // Two unlinked drivers sharing the SAME handle & driverPublicId across different venues stay SEPARATE
    await signedIngest(
      hub,
      vMiami.slug,
      vMiami.sharedSecret,
      buildUpsertEnvelope({
        venueSlug: vMiami.slug,
        lapId: "m-2",
        driverPublicId: "local_drv_1",
        passportId: null,
        driverHandle: "samelocal",
        sim: "ac",
        trackSlug: "monza",
        carSlug: "ks_ferrari_488_gt3",
        lapTimeMs: 107_000,
      }),
      nowSec,
    );
    await signedIngest(
      hub,
      vAustin.slug,
      vAustin.sharedSecret,
      buildUpsertEnvelope({
        venueSlug: vAustin.slug,
        lapId: "a-2",
        driverPublicId: "local_drv_1",
        passportId: null,
        driverHandle: "samelocal",
        sim: "ac",
        trackSlug: "monza",
        carSlug: "ks_ferrari_488_gt3",
        lapTimeMs: 108_000,
      }),
      nowSec,
    );

    const rankingsRes = await hub.app.inject({ method: "GET", url: "/api/v1/rankings?sim=ac" });
    expect(rankingsRes.statusCode).toBe(200);
    const rankings = rankingsRes.json().rankings as Array<{
      passportId: string | null;
      driverHandle: string;
      venues: string[];
      venueCount: number;
      combosRaced: number;
      totalPoints: number;
    }>;
    expect(rankings).toHaveLength(3);

    const aceRow = rankings.find((r) => r.passportId === passport.passportId)!;
    expect(aceRow.venueCount).toBe(2);
    expect(aceRow.venues.sort()).toEqual(["austin-sim", "miami-gp"]);
    expect(aceRow.combosRaced).toBe(2);
    expect(aceRow.totalPoints).toBe(50);

    const unlinkedRows = rankings.filter((r) => r.driverHandle === "samelocal");
    expect(unlinkedRows).toHaveLength(2);
    expect(unlinkedRows.every((r) => r.venueCount === 1)).toBe(true);

    // Driver profile lookup returns cross-venue best laps without claim code hash / PII
    const profileRes = await hub.app.inject({
      method: "GET",
      url: "/api/v1/drivers/globalace",
    });
    expect(profileRes.statusCode).toBe(200);
    expect(profileRes.json().driver.venuesRaced.sort()).toEqual(["austin-sim", "miami-gp"]);
    expect(profileRes.json().driver.bestLaps).toHaveLength(2);
    expect(profileRes.body).not.toContain("claimCode");
    expect(profileRes.body).not.toContain("claim_code");
  });

  it("supports inter-venue invite join and immutable frozen round standings after subsequent lap retraction", async () => {
    const fixedNowMs = 1_767_200_000_000;
    const nowSec = Math.floor(fixedNowMs / 1000);
    hub = await createHubServer({ dbPath: ":memory:", now: () => fixedNowMs });
    const cookie = await setupHubAdmin(hub);

    const vMiami = await registerAndApproveVenue(hub, cookie, {
      slug: "miami-gp",
      name: "Miami GP",
      color: "#ff3d2e",
    });
    const vDallas = await registerAndApproveVenue(hub, cookie, {
      slug: "dallas-sim",
      name: "Dallas Sim",
      color: "#10b981",
    });

    // Host creates 1-round inter-venue points series
    const createRes = await hub.app.inject({
      method: "POST",
      url: "/api/v1/inter-venue",
      payload: {
        title: "Gulf Coast GT3 Cup",
        hostVenueSlug: vMiami.slug,
        hostVenueColor: "#ff3d2e",
        kind: "points_series",
        sim: "ac",
        rules: { officialOnly: true, fixedSetupOnly: true },
        pointsTable: [25, 18, 15],
        rounds: [
          {
            roundNumber: 1,
            name: "Monza Sprint",
            trackSlug: "monza",
            carSlug: "ks_ferrari_488_gt3",
            fixedSetupOnly: true,
          },
        ],
      },
    });
    expect(createRes.statusCode).toBe(201);
    const comp = createRes.json().competition;
    const roundId = comp.rounds[0].id as string;
    const inviteCode = comp.inviteCode as string;
    expect(inviteCode).toBeTruthy();

    // Dallas joins with inviteCode
    const joinRes = await hub.app.inject({
      method: "POST",
      url: "/api/v1/inter-venue/join",
      payload: {
        inviteCode,
        venueSlug: vDallas.slug,
        venueColor: "#10b981",
      },
    });
    expect(joinRes.statusCode).toBe(200);
    expect(joinRes.json().competition.participants).toHaveLength(2);

    // Both venues ingest laps
    await signedIngest(
      hub,
      vMiami.slug,
      vMiami.sharedSecret,
      buildUpsertEnvelope({
        venueSlug: vMiami.slug,
        lapId: "cup-m1",
        version: 1,
        driverPublicId: "drv_m1",
        driverHandle: "miami_fast",
        lapTimeMs: 104_500,
      }),
      nowSec,
    );
    await signedIngest(
      hub,
      vDallas.slug,
      vDallas.sharedSecret,
      buildUpsertEnvelope({
        venueSlug: vDallas.slug,
        lapId: "cup-d1",
        version: 1,
        driverPublicId: "drv_d1",
        driverHandle: "dallas_pace",
        lapTimeMs: 105_100,
      }),
      nowSec,
    );

    // Live standings before finalization
    const liveRes = await hub.app.inject({
      method: "GET",
      url: `/api/v1/inter-venue/${comp.id}`,
    });
    expect(liveRes.statusCode).toBe(200);
    expect(liveRes.json().competition.rounds[0].frozen).toBe(false);
    expect(liveRes.json().competition.rounds[0].standings[0].driverHandle).toBe("miami_fast");
    expect(liveRes.json().competition.rounds[0].standings[0].pointsAwarded).toBe(25);

    // Finalize round 1
    const finalizeRes = await hub.app.inject({
      method: "POST",
      url: `/api/v1/inter-venue/${comp.id}/rounds/${roundId}/finalize`,
    });
    expect(finalizeRes.statusCode).toBe(200);
    expect(finalizeRes.json().results).toHaveLength(2);

    // Re-finalizing immutable round rejected with 409
    const refinalizeRes = await hub.app.inject({
      method: "POST",
      url: `/api/v1/inter-venue/${comp.id}/rounds/${roundId}/finalize`,
    });
    expect(refinalizeRes.statusCode).toBe(409);

    // Now retract Miami's lap AFTER finalization
    const retractRes = await signedIngest(
      hub,
      vMiami.slug,
      vMiami.sharedSecret,
      buildRetractEnvelope({
        venueSlug: vMiami.slug,
        lapId: "cup-m1",
        version: 2,
        reason: "post_race_audit",
      }),
      nowSec,
    );
    expect(retractRes.statusCode).toBe(202);

    // Global leaderboard no longer contains retracted lap
    const boardAfter = await hub.app.inject({
      method: "GET",
      url: "/api/v1/leaderboards?sim=ac&trackSlug=monza",
    });
    expect(boardAfter.json().entries.map((e: { lapId: string }) => e.lapId)).toEqual(["cup-d1"]);

    // Frozen round standings MUST remain completely unchanged!
    const frozenRes = await hub.app.inject({
      method: "GET",
      url: `/api/v1/inter-venue/${comp.id}`,
    });
    const round = frozenRes.json().competition.rounds[0];
    expect(round.frozen).toBe(true);
    expect(round.standings).toHaveLength(2);
    expect(round.standings[0].driverHandle).toBe("miami_fast");
    expect(round.standings[0].bestLapMs).toBe(104_500);
    expect(round.standings[0].position).toBe(1);
    expect(round.standings[0].pointsAwarded).toBe(25);
    expect(round.standings[1].driverHandle).toBe("dallas_pace");
    expect(round.standings[1].pointsAwarded).toBe(18);
  });

  it("serves the self-contained dark-motorsport HTML portal at / with safe DOM rendering", async () => {
    hub = await createHubServer({ dbPath: ":memory:" });
    const res = await hub.app.inject({ method: "GET", url: "/" });
    expect(res.statusCode).toBe(200);
    expect(String(res.headers["content-type"])).toContain("text/html");
    expect(res.body).toContain("OpenLaps");
    expect(res.body).not.toMatch(/\.innerHTML\s*=/);
    expect(res.body).toContain("textContent");
  });
});
