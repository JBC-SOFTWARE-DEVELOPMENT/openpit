/**
 * Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
 * SPDX-License-Identifier: MIT
 */
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createVenueServer, type VenueServerInstance } from "@openpit/venue-server";
import { createHubServer, type HubServerInstance } from "../src/app.js";

const SECRET_PII = {
  email: "e2e-secret@example.com",
  phone: "305-555-0123",
  waiverConsentText: "E2E PRIVATE WAIVER",
  waiverVersion: "waiver-e2e-v1",
  tags: ["vip-e2e-private"],
};

function assertNoPii(serialized: string): void {
  for (const needle of [
    SECRET_PII.email,
    SECRET_PII.phone,
    SECRET_PII.waiverConsentText,
    SECRET_PII.waiverVersion,
    SECRET_PII.tags[0]!,
  ]) {
    expect(serialized).not.toContain(needle);
  }
}

let hub: HubServerInstance | null = null;
let venue: VenueServerInstance | null = null;

afterEach(async () => {
  if (venue) {
    await venue.close();
    venue = null;
  }
  if (hub) {
    await hub.close();
    hub = null;
  }
});

describe("Cross-server Venue Server <-> OpenLaps Hub E2E", () => {
  it("flushes signed laps over real HTTP, strips all PII, pulls global leaderboard, and retracts invalidated laps", async () => {
    hub = await createHubServer({ dbPath: ":memory:" });
    await hub.app.listen({ host: "127.0.0.1", port: 0 });
    const hubPort = (hub.app.server.address() as AddressInfo).port;
    const hubUrl = `http://127.0.0.1:${hubPort}`;

    venue = await createVenueServer({ dbPath: ":memory:" });
    await venue.app.listen({ host: "127.0.0.1", port: 0 });
    const venuePort = (venue.app.server.address() as AddressInfo).port;
    const venueUrl = `http://127.0.0.1:${venuePort}`;

    // 1. Setup Hub admin & register/approve venue over real HTTP
    const hubSetupRes = await fetch(`${hubUrl}/api/v1/admin/setup`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "hubadmin", password: "HubAdminPassword!1" }),
    });
    expect(hubSetupRes.status).toBe(201);
    const hubCookie = hubSetupRes.headers.get("set-cookie")!.split(";")[0]!;

    const regRes = await fetch(`${hubUrl}/api/v1/venues/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        slug: "miami-sim-gp",
        name: "Miami Sim GP",
        city: "Miami",
        country: "US",
        color: "#ff3d2e",
      }),
    });
    expect(regRes.status).toBe(201);
    const { sharedSecret } = (await regRes.json()) as { sharedSecret: string };

    const approveRes = await fetch(`${hubUrl}/api/v1/admin/venues/miami-sim-gp/approve`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: hubCookie },
      body: JSON.stringify({ verifiedBadge: true }),
    });
    expect(approveRes.status).toBe(200);

    // 2. Setup Venue admin & add Hub peer over real HTTP
    const venueSetupRes = await fetch(`${venueUrl}/api/v1/auth/setup`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "venueadmin", password: "VenueAdminPassword!1" }),
    });
    expect(venueSetupRes.status).toBe(201);
    const venueCookie = venueSetupRes.headers.get("set-cookie")!.split(";")[0]!;

    const peerRes = await fetch(`${venueUrl}/api/v1/federation/peers`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: venueCookie },
      body: JSON.stringify({
        hubName: "OpenLaps Local Hub",
        hubUrl,
        venueSlug: "miami-sim-gp",
        sharedSecret,
        enabled: true,
        publishLaps: true,
        pullGlobal: true,
      }),
    });
    expect(peerRes.status).toBe(201);
    const peerData = (await peerRes.json()) as { peer: { id: string } };
    const peerId = peerData.peer.id;

    // 3. Create & claim Driver Passport on Hub for miami-sim-gp
    const passRes = await fetch(`${hubUrl}/api/v1/passports`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        handle: "e2e_racer",
        displayName: "E2E Racer",
        homeVenueSlug: "miami-sim-gp",
      }),
    });
    expect(passRes.status).toBe(201);
    const passData = (await passRes.json()) as {
      passport: { passportId: string };
      claimCode: string;
    };
    const passportId = passData.passport.passportId;

    const claimRes = await fetch(`${hubUrl}/api/v1/passports/claim`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        handle: "e2e_racer",
        claimCode: passData.claimCode,
        venueSlug: "miami-sim-gp",
      }),
    });
    expect(claimRes.status).toBe(200);

    // 4. Seed rig, session, and driver with SECRET PII + Passport ID on Venue Server
    const rig = venue.repos.rigs.createRig({ id: "rig-e2e-1", name: "Rig 1", zone: "main" });
    const session = venue.repos.sessions.createSession({
      type: "solo",
      mode: "hotlap",
      status: "running",
      sim: "ac",
      trackSlug: "monza",
      carSlug: "ks_ferrari_488_gt3",
      durationMinutes: 20,
    });
    const driver = venue.repos.drivers.createDriver({
      displayName: "E2E Secret Driver",
      handle: "e2e_racer",
      passportId,
      ...SECRET_PII,
    });

    // 5. Record valid lap on Venue Server & flush outbox over real HTTP
    const lap = venue.coordinator.persistAndBroadcastLap({
      sessionId: session.id,
      rigId: rig.id,
      driverId: driver.id,
      sim: "ac",
      trackSlug: "monza",
      carSlug: "ks_ferrari_488_gt3",
      lapNumber: 1,
      lapTimeMs: 105_432,
      sectorTimesMs: [34_100, 35_200, 36_132],
      isValid: true,
      verifiedContent: true,
      fixedSetup: true,
    });

    const syncRes = await fetch(`${venueUrl}/api/v1/federation/sync`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: venueCookie },
      body: JSON.stringify({ peerId }),
    });
    expect(syncRes.status).toBe(200);
    const syncBody = (await syncRes.json()) as { delivered: number; failed: number };
    expect(syncBody.delivered).toBe(1);
    expect(syncBody.failed).toBe(0);

    // 6. Verify lap appears on Hub global leaderboard & pull endpoint + ZERO PII on Hub
    const hubBoardRes = await fetch(`${hubUrl}/api/v1/leaderboards?sim=ac&trackSlug=monza`);
    expect(hubBoardRes.status).toBe(200);
    const hubBoardText = await hubBoardRes.text();
    assertNoPii(hubBoardText);
    const hubBoard = JSON.parse(hubBoardText) as {
      entries: Array<{
        lapId: string;
        venueSlug: string;
        driverHandle: string;
        passportId: string | null;
        lapTimeMs: number;
        verifiedContent: boolean;
      }>;
    };
    expect(hubBoard.entries).toHaveLength(1);
    expect(hubBoard.entries[0]!.lapId).toBe(lap.id);
    expect(hubBoard.entries[0]!.venueSlug).toBe("miami-sim-gp");
    expect(hubBoard.entries[0]!.driverHandle).toBe("e2e_racer");
    expect(hubBoard.entries[0]!.passportId).toBe(passportId);
    expect(hubBoard.entries[0]!.lapTimeMs).toBe(105_432);
    expect(hubBoard.entries[0]!.verifiedContent).toBe(true);

    // Venue Server pulls global times back from Hub via /api/v1/leaderboards/pull
    const pullRes = await fetch(`${venueUrl}/api/v1/federation/pull`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: venueCookie },
      body: JSON.stringify({ peerId, sim: "ac", trackSlug: "monza" }),
    });
    expect(pullRes.status).toBe(200);
    const pullText = await pullRes.text();
    assertNoPii(pullText);
    const pullBody = JSON.parse(pullText) as { fetched: number; cached: number };
    expect(pullBody.fetched).toBe(1);
    expect(pullBody.cached).toBe(1);

    // Also verify raw Hub SQLite DB tables contain zero PII strings
    for (const table of [
      "global_laps",
      "passports",
      "passport_venue_links",
      "venues",
      "global_lap_tombstones",
    ]) {
      const dbDump = JSON.stringify(hub.db.prepare(`SELECT * FROM ${table}`).all());
      assertNoPii(dbDump);
    }

    // 7. Invalidate lap via Venue Server Lap Editor -> flush outbox -> verify retracted on Hub
    const patchRes = await fetch(`${venueUrl}/api/v1/laps/${lap.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: venueCookie },
      body: JSON.stringify({ isValid: false, invalidReason: "steward_track_limits" }),
    });
    expect(patchRes.status).toBe(200);

    const syncRetractRes = await fetch(`${venueUrl}/api/v1/federation/sync`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: venueCookie },
      body: JSON.stringify({ peerId }),
    });
    expect(syncRetractRes.status).toBe(200);
    const syncRetract = (await syncRetractRes.json()) as { delivered: number; failed: number };
    expect(syncRetract.delivered).toBe(1);
    expect(syncRetract.failed).toBe(0);

    const boardAfterRetract = (await (
      await fetch(`${hubUrl}/api/v1/leaderboards?sim=ac&trackSlug=monza`)
    ).json()) as { entries: unknown[] };
    expect(boardAfterRetract.entries).toHaveLength(0);

    const storedLap = hub.db
      .prepare("SELECT retracted, is_valid, retract_reason FROM global_laps WHERE lap_id = ?")
      .get(lap.id) as { retracted: number; is_valid: number; retract_reason: string };
    expect(storedLap.retracted).toBe(1);
    expect(storedLap.is_valid).toBe(0);
    expect(storedLap.retract_reason).toBe("steward_track_limits");
  });
});
